# 卸载提示蜂

桌面卸载前先保存内容并退出提示蜂。安装包自带卸载入口，不需要另行下载卸载程序。桌面卸载只移除程序，保留 TXT 词集、附件及用户设置。

## Windows

打开“设置 → 应用 → 已安装的应用”，找到 Prombee 并卸载；也可使用开始菜单中的“Uninstall Prombee”或安装目录中的 `unins000.exe`。

## Red Hat 系 Linux

从应用菜单打开“卸载提示蜂”，运行 `prombee-uninstall`，或执行：

```bash
sudo dnf remove prombee
```

## Debian / Ubuntu

从应用菜单打开“卸载提示蜂”，运行 `prombee-uninstall`，或执行：

```bash
sudo apt remove prombee
```

## macOS

待 macOS 安装包发布后，可使用 DMG 中的 `Uninstall-Prombee.command`，确认后将应用移入废纸篓；也可自行把 Applications 中的 Prombee 移入废纸篓。词集与用户数据保留。

## Android / iOS

使用系统的移除应用功能。移动系统卸载可能删除私有词集和设置，卸载前请从文件页另存需要保留的词集；覆盖更新通常保留应用数据。iOS 尚未提供安装发布包。
