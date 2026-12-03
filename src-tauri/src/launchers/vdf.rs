//! Lightweight Valve Data Format (VDF / ACF) parser and updater.
//! Handles Steam's `loginusers.vdf`, `libraryfolders.vdf`, `appmanifest_*.acf`, and `localconfig.vdf`.

use std::collections::BTreeMap;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum VdfValue {
    String(String),
    Object(BTreeMap<String, VdfValue>),
}

impl VdfValue {
    pub fn as_str(&self) -> Option<&str> {
        match self {
            VdfValue::String(s) => Some(s.as_str()),
            VdfValue::Object(_) => None,
        }
    }

    pub fn as_obj(&self) -> Option<&BTreeMap<String, VdfValue>> {
        match self {
            VdfValue::Object(map) => Some(map),
            VdfValue::String(_) => None,
        }
    }

    pub fn as_obj_mut(&mut self) -> Option<&mut BTreeMap<String, VdfValue>> {
        match self {
            VdfValue::Object(map) => Some(map),
            VdfValue::String(_) => None,
        }
    }

    pub fn get(&self, key: &str) -> Option<&VdfValue> {
        self.as_obj()?.get(key)
    }

    /// Case-insensitive lookup inside an Object
    pub fn get_ci(&self, key: &str) -> Option<&VdfValue> {
        let obj = self.as_obj()?;
        if let Some(v) = obj.get(key) {
            return Some(v);
        }
        let lower = key.to_lowercase();
        obj.iter()
            .find(|(k, _)| k.to_lowercase() == lower)
            .map(|(_, v)| v)
    }
}

pub trait VdfMapExt {
    fn get_ci(&self, key: &str) -> Option<&VdfValue>;
}

impl VdfMapExt for BTreeMap<String, VdfValue> {
    fn get_ci(&self, key: &str) -> Option<&VdfValue> {
        if let Some(v) = self.get(key) {
            return Some(v);
        }
        let lower = key.to_lowercase();
        self.iter()
            .find(|(k, _)| k.to_lowercase() == lower)
            .map(|(_, v)| v)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Token {
    String(String),
    LBrace,
    RBrace,
}

fn tokenize(input: &str) -> Vec<Token> {
    let mut tokens = Vec::new();
    let chars: Vec<char> = input.chars().collect();
    let mut i = 0;

    while i < chars.len() {
        let c = chars[i];
        if c.is_whitespace() {
            i += 1;
            continue;
        }
        // Line comments //
        if c == '/' && i + 1 < chars.len() && chars[i + 1] == '/' {
            while i < chars.len() && chars[i] != '\n' {
                i += 1;
            }
            continue;
        }
        if c == '{' {
            tokens.push(Token::LBrace);
            i += 1;
            continue;
        }
        if c == '}' {
            tokens.push(Token::RBrace);
            i += 1;
            continue;
        }
        if c == '"' {
            i += 1;
            let mut s = String::new();
            while i < chars.len() && chars[i] != '"' {
                if chars[i] == '\\' && i + 1 < chars.len() {
                    let next = chars[i + 1];
                    match next {
                        'n' => s.push('\n'),
                        't' => s.push('\t'),
                        '\\' => s.push('\\'),
                        '"' => s.push('"'),
                        other => {
                            s.push('\\');
                            s.push(other);
                        }
                    }
                    i += 2;
                } else {
                    s.push(chars[i]);
                    i += 1;
                }
            }
            if i < chars.len() && chars[i] == '"' {
                i += 1;
            }
            tokens.push(Token::String(s));
            continue;
        }
        // Unquoted token
        let mut s = String::new();
        while i < chars.len()
            && !chars[i].is_whitespace()
            && chars[i] != '{'
            && chars[i] != '}'
            && chars[i] != '"'
        {
            s.push(chars[i]);
            i += 1;
        }
        if !s.is_empty() {
            tokens.push(Token::String(s));
        }
    }

    tokens
}

pub fn parse_vdf(input: &str) -> Result<BTreeMap<String, VdfValue>, String> {
    let tokens = tokenize(input);
    let mut pos = 0;
    parse_object(&tokens, &mut pos, false)
}

fn parse_object(
    tokens: &[Token],
    pos: &mut usize,
    expect_rbrace: bool,
) -> Result<BTreeMap<String, VdfValue>, String> {
    let mut map = BTreeMap::new();
    while *pos < tokens.len() {
        match &tokens[*pos] {
            Token::RBrace => {
                if expect_rbrace {
                    *pos += 1;
                    return Ok(map);
                } else {
                    return Err("Unexpected '}' at root level".to_string());
                }
            }
            Token::String(key) => {
                let key = key.clone();
                *pos += 1;
                if *pos >= tokens.len() {
                    return Err(format!("Unexpected EOF after key '{}'", key));
                }
                match &tokens[*pos] {
                    Token::LBrace => {
                        *pos += 1;
                        let child = parse_object(tokens, pos, true)?;
                        map.insert(key, VdfValue::Object(child));
                    }
                    Token::String(val) => {
                        let val = val.clone();
                        *pos += 1;
                        map.insert(key, VdfValue::String(val));
                    }
                    Token::RBrace => {
                        return Err(format!("Unexpected '}}' after key '{}'", key));
                    }
                }
            }
            Token::LBrace => {
                return Err("Unexpected '{' without key".to_string());
            }
        }
    }
    if expect_rbrace {
        Err("Unclosed '{' in VDF".to_string())
    } else {
        Ok(map)
    }
}

fn escape_vdf_str(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\n' => out.push_str("\\n"),
            '\t' => out.push_str("\\t"),
            other => out.push(other),
        }
    }
    out
}

pub fn serialize_vdf(map: &BTreeMap<String, VdfValue>) -> String {
    let mut out = String::new();
    write_vdf_map(map, 0, &mut out);
    out
}

fn write_vdf_map(map: &BTreeMap<String, VdfValue>, indent: usize, out: &mut String) {
    let pad = "\t".repeat(indent);
    for (k, v) in map {
        match v {
            VdfValue::String(s) => {
                out.push_str(&format!(
                    "{}\"{}\"\t\t\"{}\"\n",
                    pad,
                    escape_vdf_str(k),
                    escape_vdf_str(s)
                ));
            }
            VdfValue::Object(child) => {
                out.push_str(&format!("{}\"{}\"\n{}{{\n", pad, escape_vdf_str(k), pad));
                write_vdf_map(child, indent + 1, out);
                out.push_str(&format!("{}}}\n", pad));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_updates_loginusers_vdf() {
        let sample = r#"
"users"
{
	"76561198000000001"
	{
		"AccountName"		"player_one"
		"PersonaName"		"Player One"
		"RememberPassword"		"1"
		"WantsOfflineMode"		"0"
		"MostRecent"		"1"
		"Timestamp"		"1700000000"
	}
	"76561198000000002"
	{
		"AccountName"		"player_two"
		"PersonaName"		"Player Two"
		"RememberPassword"		"1"
		"MostRecent"		"0"
	}
}
"#;
        let parsed = parse_vdf(sample).expect("valid vdf");
        let users = parsed.get("users").and_then(|v| v.as_obj()).unwrap();
        assert_eq!(users.len(), 2);
        let u1 = users.get("76561198000000001").unwrap();
        assert_eq!(u1.get("AccountName").and_then(|v| v.as_str()), Some("player_one"));
        let serialized = serialize_vdf(&parsed);
        let reparsed = parse_vdf(&serialized).expect("reparsed vdf");
        assert_eq!(parsed, reparsed);
    }
}
