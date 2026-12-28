<div align="center">

# GlassDesk

**适用于 Windows 11 的浅色磨砂玻璃桌面管理系统 & macOS 风格 Dock 栏**

![Platform](https://img.shields.io/badge/Platform-Windows%2011%20(x64)-0078D4?style=flat-square&logo=windows11)
![Electron](https://img.shields.io/badge/Electron-31.0-47848F?style=flat-square&logo=electron)
![Release](https://img.shields.io/badge/Release-v0.1.0--beta.2-38BDF8?style=flat-square)
![License](https://img.shields.io/badge/License-MIT-34C759?style=flat-square)

*不改注册表 · 不替换 Explorer · 不移动桌面原文件 · 纯用户态安全运行*

</div>

---

## ✨ 核心亮点

| 模块 | 功能特色 |
| :--- | :--- |
| **🧊 浅色透明磨砂分类框 & 三种整理模式** | 支持 **默认 / 半隐藏 / 全隐藏** 三种桌面整理模式：默认完整显示磨砂分类框（支持新建/编辑自定义分类栏、智能归类、跨框拖拽、无干扰纯净悬停与居中扩散动画）；**半隐藏**时所有分类框嵌入左右屏幕边缘仅露出分类标签，鼠标悬停即顺滑展开、移走自动收回；**全隐藏**时桌面完全清空，点击 Dock 回收站左侧**「文件管理集」**图标如开箱般“吐出” 3 栏横向分类框（滚轮/拖拽丝滑左右切换，点击空白处即刻收起）。 |
| **🚀 仿 macOS Dock 栏 & 任务栏实时同步** | 悬停波浪放大与自由拖拽排序；**窗口最大化/全屏时自动丝滑下沉隐藏，取消最大化后弹性滑出**；实时同步 Windows 任务栏已打开软件，**一键同步全部 Windows 11 任务栏固定应用**（含经典 `.lnk`、`ImplicitAppShortcuts` 以及 ChatGPT / Outlook / 截图工具等 Store/MSIX 应用），并支持通过文件选择框或直接拖放添加任意快捷方式到 Dock；点击 Dock 或应用内 `—` 均以 1:1 实时高清画面缩球飞入 Dock 融合（同步隐藏系统默认缩下动画，退出自动还原），长按 300ms 打开多窗口选择卡。 |
| **🌊 对称流体声波 / 细腻细柱** | 通过 Windows 原生 WASAPI Loopback 只读监听系统播放音频并做实时 FFT 频谱分析，桌面中下方随音乐节奏对称起伏；支持**流体 + 细柱融合 / 对称流体声波 / 细腻对称细柱**三种样式、无框或玻璃底切换、自由拖动位置与灵敏度调节，静音自动休眠零占用。 |
| **💿 半圆逆时针磨砂歌词转盘** | 通过 Windows 11 原生 GSMTC 优先适配网易云音乐（同时兼容主流播放器）获取歌名、歌手、高清封面与进度，自动匹配并缓存 `.lrc` 时间轴歌词，暂停时歌词立即同步暂停、超长歌词缓慢平滑左移完整展示；右侧圆形唱片支持切换**歌曲原图 / 无色透明玻璃 / 原图去色**，左侧歌词沿半圆轨迹**逆时针转动**，采用可自由换色的磨砂透明玻璃字体，悬停唱片可直接控制**上一曲 / 暂停播放 / 下一曲**。 |
| **🌪️ 磨砂回收站磁盘清理 & 吸尘器动画** | 点击 Dock 回收站以磨砂玻璃面板浏览本机多块磁盘文件与文件夹，支持跨盘批量勾选与标红**「永久清除」**开关（带系统关键路径保护与二次防误删确认）；确认后触发全屏**吸尘器清理动画**——回收站放大聚光、顶部避开分类框横向顺序浮现对应磁盘、使用原文件高清图标从磁盘剥离并吸入回收站。 |
| **🛡️ 系统安全与崩溃自愈** | 全程用户态运行，不修改 Windows 注册表、不注入/替换 `explorer.exe`；独立看门狗进程 `DesktopSessionV4` 实时监控进程与心跳，退出或异常无响应时自动恢复 Windows 原桌面图标。 |

## 🏗️ 系统架构

```mermaid
flowchart LR
  subgraph Electron["Electron 31 (沙箱隔离 / ContextIsolation)"]
    Main["Main Process\n调度 · 扫描 · 图标缓存 · IPC"]
    Desktop["Desktop Window\n磨砂分类框 · 声波 · 回收站清理面板"]
    Dock["Dock Window\n波浪放大 · 任务栏同步 · 窗口选择卡"]
    FX["FX Overlay Window\n光球融合缩放 · 吸尘器清理动画"]
  end

  subgraph Native["零外部依赖 Windows 原生助手 (.NET Framework 4.8)"]
    DS["DesktopSessionV4\n安全隐显原图标 · HWND_BOTTOM · 截屏"]
    TS["TaskbarSyncV12\n窗口枚举 · 任务栏固定同步 · DWM 屏蔽/还原 · 无闪预拦截 · 回收站"]
    IE["IconExtractor\nIShellItemImageFactory 128px 图标"]
    AC["AudioCapture\nWASAPI Loopback 24 段 FFT"]
    MS["MediaSessionV2\nGSMTC + 网易云三层切歌控制 · 封面校验"]
    DP["DesktopPositions\nUI Automation 初始坐标采集"]
  end

  Main <--> Desktop
  Main <--> Dock
  Main <--> FX
  Main <--> DS
  Main <--> TS
  Main <--> IE
  Main <--> AC
  Main <--> MS
  Main <--> DP
```

## ⚡ 快速上手

### 方式一：直接下载 Windows `.exe`（推荐，无需 Node.js）
前往 [GitHub Releases](https://github.com/AIRSTAR-CN/GlassDesk/releases) 下载最新 Beta 版的安装包或便携版：
- **`GlassDesk-0.1.0-beta.2-Setup.exe`**：标准安装版（无需管理员权限，自动创建快捷方式）
- **`GlassDesk-0.1.0-beta.2-Portable.exe`**：单文件免安装便携版（双击即用）

### 方式二：从源码运行 / 自行打包 `.exe`
- **环境要求**：Windows 11（64 位，内置 .NET Framework 4.8）+ [Node.js](https://nodejs.org/) 18+

```powershell
git clone https://github.com/AIRSTAR-CN/GlassDesk.git
cd GlassDesk
npm install
```

启动或打包方式（**无需管理员权限**）：
- **静默启动**：双击项目根目录的 `start-glassdesk.vbs`
- **命令行启动**：执行 `npm start` 或双击 `start-glassdesk.bat`
- **自行打包为 Windows `.exe`**：执行 `npm run dist`（输出至 `dist/` 目录）

### 开机自启（手动配置 · 零注册表）
GlassDesk 不主动写入注册表或系统启动项。如需开机自动静默启动，可按以下步骤通过 Windows 启动文件夹手动配置：
1. 在项目根目录右键 `start-glassdesk.vbs`，选择 **「显示更多选项 → 创建快捷方式」**（请创建快捷方式，**不要**把 `start-glassdesk.vbs` 原文件直接移走）；
2. 按 `Win + R` 打开运行窗口，输入 `shell:startup` 并回车，打开当前用户的 Windows 启动文件夹；
3. 将第 1 步创建的快捷方式移入该启动文件夹即可，下次登录 Windows 时会自动静默启动。

> **取消开机自启**：再次按 `Win + R` 输入 `shell:startup` 打开启动文件夹，删除其中的 `start-glassdesk.vbs` 快捷方式即可（也可在「任务管理器 → 启动应用」中随时禁用）。

> 如需自行重新编译全部 C# 原生模块，请先退出运行中的 GlassDesk，再在 64 位 Windows PowerShell 中执行：
> ```powershell
> .\native\build.ps1
> ```

## ⌨️ 快捷键与常用操作

| 操作 / 快捷键 | 说明 |
| :--- | :--- |
| `Ctrl + Shift + Space` | 显示 / 隐藏桌面磨砂分类框（一键切回原桌面） |
| `Ctrl + Alt + Q` | 安全退出 GlassDesk 并自动恢复 Windows 原桌面图标 |
| `Ctrl + K`（桌面聚焦时） | 打开全局 Spotlight 搜索桌面文件、文件夹与快捷方式 |
| `Esc` | 收起展开的分类框、设置面板、搜索框或回收站清理面板 |
| **Dock 图标左键短按** | 启动应用 / 活跃窗口光球最小化缩入 / 最小化窗口光球弹出恢复 |
| **Dock 图标左键长按（300ms）** | 弹出该应用的磨砂窗口选择卡（支持多窗口切换与关闭） |
| **Dock 图标中键点击** | 为应用打开一个新窗口实例 |
| **Dock 图标按住拖动** | 自由调整已固定区 / 已打开区各自的应用顺序 |

## 🔒 安全与隐私说明

1. **只读收纳，绝不乱动桌面文件**：桌面分类框仅读取并展示桌面项目，删除自定义分类栏不会删除任何真实文件。
2. **受保护系统路径拦截**：磨砂回收站清理工具内置系统安全保护，自动拦截磁盘根目录、`C:\Windows`、`Program Files`、`Users\Default`、`Boot`、`Recovery`、`$Recycle.Bin`、UNC 网络路径及指向系统目录的符号链接；默认使用系统回收站（可还原），仅在主动勾选标红「永久清除」并通过二次确认后才彻底删除。
3. **纯本地离线运行**：音频频谱采样与配置缓存（`%APPDATA%\glassdesk-win11`）完全在本地完成，不联网上传任何数据。
4. **应急恢复**：若意外强制结束所有进程导致原桌面图标未显示，在桌面空白处右键选择 **「查看 → 显示桌面图标」** 即可立刻恢复。

## 📄 开源协议

本项目基于 [MIT License](LICENSE) 开源。
