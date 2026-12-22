import Foundation
import KnottyCore

/// Lightweight bilingual (`en` default / `zh-CN`) localization helper for Knotty's native macOS app.
/// Views read `store.language` directly so switching languages updates every open surface immediately.
enum L10n {
    @inline(__always)
    static func tr(_ en: String, _ zh: String, lang: AppLanguage) -> String {
        switch lang {
        case .en: return en
        case .zhCN: return zh
        }
    }

    // MARK: - Capability Choice Localization (Bridging Live Daemon English Labels to zh-CN)

    static func localizedModeLabel(_ choice: AgentOptionChoice, lang: AppLanguage) -> String {
        guard lang == .zhCN else { return choice.label }
        switch choice.value {
        case "auto": return "自动模式"
        case "accept-edits", "acceptEdits", "auto_edit": return "自动同意编辑"
        case "plan": return "规划模式"
        case "default": return "请求确认"
        case "manual": return "手动确认"
        case "dontAsk": return "拒绝未授权"
        case "full-auto": return "工作区免确认"
        case "on-request": return "按需询问"
        case "read-only": return "只读审查"
        case "turbo": return "极速全权"
        default: return choice.label
        }
    }

    static func localizedModeShortLabel(_ choice: AgentOptionChoice, lang: AppLanguage) -> String {
        if let badge = choice.badge, !badge.isEmpty {
            return badge
        }
        return localizedModeLabel(choice, lang: lang)
    }

    static func localizedEffortDescription(_ choice: AgentOptionChoice, lang: AppLanguage) -> String? {
        guard lang == .zhCN else { return choice.description }
        switch choice.value {
        case "none": return "不启用额外推理"
        case "minimal": return "极简推理"
        case "low": return "快速轻量推理"
        case "medium": return "均衡速度与推理深度"
        case "high": return "复杂问题深度推理"
        case "xhigh": return "超高推理深度"
        case "max": return "最大推理深度"
        case "ultra": return "最大推理并支持自动委托"
        case "persistent": return "持久自主推进长任务"
        default: return choice.description
        }
    }

    static func localizedWorkflowDescription(_ choice: AgentOptionChoice, lang: AppLanguage) -> String? {
        guard lang == .zhCN else { return choice.description }
        switch choice.value {
        case "/swarm": return "多 Agent 并行蜂群协作"
        case "/goal": return "目标驱动持续迭代推进"
        case "/plan": return "先产出详细实施方案"
        case "/boost": return "强化深度推理执行"
        case "/grill-me": return "深度追问与方案压力测试"
        case "/teamwork": return "多角色分工协作"
        case "/review": return "审查当前代码变更"
        case "/security-review": return "对当前分支变更执行安全审查"
        default: return choice.description
        }
    }

    static func localizedToggleShortLabel(for choice: AgentOptionChoice, lang: AppLanguage) -> String {
        switch choice.value {
        case "--search": return tr("Web Search", "联网搜索", lang: lang)
        case "--worktree": return "Worktree"
        case "--sandbox": return tr("Sandbox", "沙箱隔离", lang: lang)
        default: return choice.label
        }
    }

    static func localizedToggleDescription(for choice: AgentOptionChoice, lang: AppLanguage) -> String {
        guard lang == .zhCN else { return choice.description ?? choice.label }
        switch choice.value {
        case "--search": return "启用实时网页搜索工具 (--search)"
        case "--worktree": return "在新建的独立 Git Worktree 中运行 (--worktree)"
        case "--sandbox": return "启用受限终端沙箱 (--sandbox)"
        default: return choice.description ?? choice.label
        }
    }

    static func localizedAntigravityOfflineToast(actionEn: String, actionZh: String, lang: AppLanguage) -> String {
        tr(
            "Antigravity Desktop is offline. Copied /knotty — paste it into Antigravity Desktop, then click \(actionEn).",
            "Antigravity 桌面端未上线，已复制 /knotty，请粘贴到桌面端对话上线后再点击\(actionZh)",
            lang: lang
        )
    }
}
