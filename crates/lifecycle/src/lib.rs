//! Desktop startup and uninstall policy shared by the native launchers.
mod cleanup;
#[cfg(target_os = "linux")]
mod linux;

use anyhow::Result;
use std::path::PathBuf;

#[must_use = "keep the installer guard alive until the editor exits"]
pub struct Instance {
    #[cfg(windows)]
    _mutex: std::os::windows::io::OwnedHandle,
}

/// Inno checks AppMutex during upgrade and removal. Like 1.0.7, multiple
/// editors may hold handles; the name survives until the last one exits.
pub fn acquire() -> Result<Instance> {
    #[cfg(windows)]
    {
        use std::os::windows::io::{FromRawHandle, OwnedHandle};
        use windows_sys::{Win32::System::Threading::CreateMutexW, core::w};
        // SAFETY: default security, no initial ownership, static UTF-16 name.
        let handle = unsafe { CreateMutexW(std::ptr::null(), 0, w!("Prombee.Desktop")) };
        if handle.is_null() {
            return Err(std::io::Error::last_os_error().into());
        }
        // SAFETY: CreateMutexW returns a new handle even for an existing mutex.
        Ok(Instance {
            _mutex: unsafe { OwnedHandle::from_raw_handle(handle) },
        })
    }
    #[cfg(not(windows))]
    Ok(Instance {})
}

pub fn data_dir() -> Result<PathBuf> {
    #[cfg(target_os = "linux")]
    if linux::installed(&prombee_storage::application_root()?) {
        return linux::installed_data();
    }
    prombee_storage::data_dir()
}

/// Call only for explicit uninstall, before opening any editor or registry.
pub fn uninstall_data() -> Result<()> {
    cleanup::Locations::current()?.clean()
}

#[cfg(test)]
mod tests;
