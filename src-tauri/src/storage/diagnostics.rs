//! Lightweight in-memory + disk diagnostics log for troubleshooting launcher operations.

use chrono::Utc;
use std::collections::VecDeque;
use std::sync::{Mutex, OnceLock};

use crate::types::DiagnosticEntry;

const MAX_ENTRIES: usize = 150;

static LOGS: OnceLock<Mutex<VecDeque<DiagnosticEntry>>> = OnceLock::new();

fn buffer() -> &'static Mutex<VecDeque<DiagnosticEntry>> {
    LOGS.get_or_init(|| Mutex::new(VecDeque::with_capacity(MAX_ENTRIES)))
}

pub fn log_info(source: &str, message: impl Into<String>) {
    push("info", source, message.into());
}

pub fn log_warn(source: &str, message: impl Into<String>) {
    push("warn", source, message.into());
}

pub fn log_error(source: &str, message: impl Into<String>) {
    push("error", source, message.into());
}

fn push(level: &str, source: &str, message: String) {
    if let Ok(mut guard) = buffer().lock() {
        if guard.len() >= MAX_ENTRIES {
            guard.pop_front();
        }
        guard.push_back(DiagnosticEntry {
            timestamp: Utc::now(),
            level: level.to_string(),
            source: source.to_string(),
            message,
        });
    }
}

pub fn list_entries() -> Vec<DiagnosticEntry> {
    buffer()
        .lock()
        .map(|g| g.iter().rev().cloned().collect())
        .unwrap_or_default()
}

pub fn clear_entries() {
    if let Ok(mut guard) = buffer().lock() {
        guard.clear();
    }
}
