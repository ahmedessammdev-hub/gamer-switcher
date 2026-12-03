//! Lightweight GitHub Releases update checker.

use anyhow::{Context, Result};
use serde::Deserialize;

use crate::types::UpdateCheckResult;

pub const APP_VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Deserialize)]
struct GithubRelease {
    tag_name: String,
    html_url: String,
    body: Option<String>,
}

fn parse_semver_tuple(ver: &str) -> (u32, u32, u32) {
    let cleaned = ver.trim().trim_start_matches('v').trim_start_matches('V');
    let base = cleaned.split('-').next().unwrap_or(cleaned);
    let mut parts = base.split('.').filter_map(|p| p.parse::<u32>().ok());
    (
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
    )
}

pub fn is_newer_version(current: &str, candidate: &str) -> bool {
    parse_semver_tuple(candidate) > parse_semver_tuple(current)
}

pub async fn check_github_release(repo_slug: &str) -> Result<UpdateCheckResult> {
    let trimmed = repo_slug.trim().trim_matches('/');
    if trimmed.is_empty() || !trimmed.contains('/') {
        anyhow::bail!("Invalid GitHub repository slug (expected 'owner/repo')");
    }

    let url = format!("https://api.github.com/repos/{trimmed}/releases/latest");
    let client = reqwest::Client::builder()
        .user_agent("GamerSwitcher/0.3.0")
        .build()?;

    let resp = client
        .get(&url)
        .send()
        .await
        .context("Failed to reach GitHub Releases API")?;

    if resp.status().as_u16() == 404 {
        return Ok(UpdateCheckResult {
            current_version: APP_VERSION.to_string(),
            latest_version: None,
            update_available: false,
            release_url: None,
            release_notes: None,
        });
    }
    if !resp.status().is_success() {
        anyhow::bail!("GitHub API returned HTTP {}", resp.status());
    }

    let rel: GithubRelease = resp.json().await.context("Invalid GitHub release JSON")?;
    let latest_clean = rel
        .tag_name
        .trim_start_matches('v')
        .trim_start_matches('V')
        .to_string();
    let update_available = is_newer_version(APP_VERSION, &latest_clean);

    Ok(UpdateCheckResult {
        current_version: APP_VERSION.to_string(),
        latest_version: Some(latest_clean),
        update_available,
        release_url: Some(rel.html_url),
        release_notes: rel.body,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_semver_tags() {
        assert!(is_newer_version("0.3.0", "v0.3.1"));
        assert!(is_newer_version("0.3.0", "0.4.0"));
        assert!(!is_newer_version("0.3.0", "v0.3.0"));
        assert!(!is_newer_version("0.3.0", "0.2.9"));
    }
}
