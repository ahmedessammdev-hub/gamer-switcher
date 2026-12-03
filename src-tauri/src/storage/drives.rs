use crate::types::DriveInfo;

#[cfg(target_os = "windows")]
pub fn list_fixed_drives() -> Vec<DriveInfo> {
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;
    use windows_sys::Win32::Storage::FileSystem::{
        GetDiskFreeSpaceExW, GetDriveTypeW, GetLogicalDrives, GetVolumeInformationW,
    };

    // DRIVE_FIXED == 3
    const DRIVE_FIXED: u32 = 3;

    let mut drives = Vec::new();
    let mask = unsafe { GetLogicalDrives() };
    if mask == 0 {
        return drives;
    }

    for i in 0..26u8 {
        if (mask & (1 << i)) == 0 {
            continue;
        }
        let letter_char = (b'A' + i) as char;
        let mount_path = format!("{}:\\", letter_char);
        let mut wide_root: Vec<u16> = mount_path.encode_utf16().chain(std::iter::once(0)).collect();

        let drive_type = unsafe { GetDriveTypeW(wide_root.as_ptr()) };
        if drive_type != DRIVE_FIXED {
            continue;
        }

        let mut free_bytes_avail: u64 = 0;
        let mut total_bytes: u64 = 0;
        let mut total_free_bytes: u64 = 0;

        let ok = unsafe {
            GetDiskFreeSpaceExW(
                wide_root.as_ptr(),
                &mut free_bytes_avail,
                &mut total_bytes,
                &mut total_free_bytes,
            )
        };
        if ok == 0 || total_bytes == 0 {
            continue;
        }

        let mut label_buf = [0u16; 260];
        let label = unsafe {
            let vol_ok = GetVolumeInformationW(
                wide_root.as_mut_ptr(),
                label_buf.as_mut_ptr(),
                label_buf.len() as u32,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                0,
            );
            if vol_ok != 0 {
                let len = label_buf
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(label_buf.len());
                let s = OsString::from_wide(&label_buf[..len])
                    .to_string_lossy()
                    .trim()
                    .to_string();
                if s.is_empty() {
                    None
                } else {
                    Some(s)
                }
            } else {
                None
            }
        };

        let free_bytes = free_bytes_avail;
        let used_bytes = total_bytes.saturating_sub(free_bytes);
        let used_percent = ((used_bytes as f64 / total_bytes as f64) * 100.0) as f32;

        drives.push(DriveInfo {
            letter: format!("{}:", letter_char),
            mount_path,
            label,
            total_bytes,
            free_bytes,
            used_bytes,
            used_percent,
        });
    }

    drives
}

#[cfg(not(target_os = "windows"))]
pub fn list_fixed_drives() -> Vec<DriveInfo> {
    Vec::new()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn win32_storage_drives_returns_entries() {
        let list = list_fixed_drives();
        #[cfg(target_os = "windows")]
        {
            assert!(!list.is_empty(), "Expected at least one fixed drive");
            assert!(list[0].total_bytes > 0);
        }
    }
}
