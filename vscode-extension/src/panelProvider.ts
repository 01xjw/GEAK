import * as vscode from 'vscode';
import { AgentManager } from './agentManager';
import { AgentState } from './types';

export class PanelProvider {
    private panel?: vscode.WebviewPanel;
    private disposables: vscode.Disposable[] = [];
    
    constructor(
        private context: vscode.ExtensionContext,
        private agentManager: AgentManager
    ) {
        // Listen to state changes
        agentManager.onStateChange(state => {
            this.updatePanel(state);
        });
    }
    
    public isVisible(): boolean {
        return this.panel !== undefined;
    }
    
    /**
     * Check if panel has messages displayed
     */
    public hasMessages(): boolean {
        const state = this.agentManager.getState();
        return state.messages.length > 0;
    }
    
    /**
     * Clear messages and reset to task input view
     */
    public clearAndReset(): void {
        this.agentManager.clearMessages();
        // Panel will auto-update via state change listener
    }
    
    public show(taskId?: string) {
        if (this.panel) {
            this.panel.reveal(vscode.ViewColumn.One);
            if (taskId) {
                this.scrollToTask(taskId);
            }
            return;
        }
        
        this.panel = vscode.window.createWebviewPanel(
            'miniSweAgentChat',
            'GEAK-AGENT Chat',
            vscode.ViewColumn.One,
            {
                enableScripts: true,
                retainContextWhenHidden: true,
                localResourceRoots: [
                    vscode.Uri.joinPath(this.context.extensionUri, 'media')
                ]
            }
        );
        
        this.panel.webview.html = this.getHtmlForWebview(this.panel.webview);
        
        // Handle messages from webview
        this.panel.webview.onDidReceiveMessage(
            message => this.handleMessage(message),
            null,
            this.disposables
        );
        
        // Clean up when panel is closed
        this.panel.onDidDispose(
            () => {
                this.panel = undefined;
                this.disposables.forEach(d => d.dispose());
                this.disposables = [];
            },
            null,
            this.disposables
        );
        
        // Send initial state
        this.updatePanel(this.agentManager.getState());
        
        if (taskId) {
            // Wait a bit for webview to load
            setTimeout(() => this.scrollToTask(taskId), 100);
        }
    }
    
    private handleMessage(message: any) {
        switch (message.command) {
            case 'startTask':
                // Start agent from panel
                this.agentManager.startAgent(message.task);
                break;
                
            case 'approveAction':
                this.agentManager.handleAction(message.actionId, 'approve');
                break;
                
            case 'rejectAction':
                vscode.window.showInputBox({
                    prompt: 'Why are you rejecting this action? (optional)',
                    placeHolder: 'e.g., This command is too risky'
                }).then(reason => {
                    if (reason !== undefined) {
                        this.agentManager.handleAction(message.actionId, 'reject', reason);
                    }
                });
                break;
                
            case 'editAction':
                this.handleEditAction(message.actionId);
                break;
                
            case 'setMode':
                this.agentManager.setMode(message.mode);
                break;

            case 'refreshStrategies':
                this.agentManager.refreshStrategyList();
                break;

            case 'exploreStrategies':
                this.agentManager.exploreStrategies(message.indices || []);
                break;

            case 'selectStrategy':
                this.agentManager.handleStrategySelection(message.strategyId, 'select');
                break;

            case 'skipStrategy':
                this.agentManager.handleStrategySelection(null, 'skip');
                break;

            case 'startAutoOptimize':
                // Auto mode: set YOLO, then start agent
                this.agentManager.setMode('yolo');
                this.agentManager.startAgent(message.task);
                break;

            case 'stopAgent':
                vscode.commands.executeCommand('mini-swe-agent.stop');
                break;

            case 'openSettings':
                vscode.commands.executeCommand('workbench.action.openSettings', 'mini-swe-agent');
                break;

            case 'showTask':
                this.scrollToTask(message.taskId);
                break;

            case 'setConfig':
                {
                    const config = vscode.workspace.getConfiguration('mini-swe-agent');
                    config.update(message.key, message.value, vscode.ConfigurationTarget.Workspace);
                }
                break;
        }
    }
    
    private async handleEditAction(actionId: string) {
        const state = this.agentManager.getState();
        const message = state.messages.find(m => m.actionId === actionId);
        
        if (!message || !message.actionCommand) {
            return;
        }
        
        const edited = await vscode.window.showInputBox({
            prompt: 'Edit the command:',
            value: message.actionCommand,
            valueSelection: [0, message.actionCommand.length]
        });
        
        if (edited) {
            this.agentManager.handleAction(actionId, 'approve', undefined, edited);
        }
    }
    
    public scrollToTask(taskId: string) {
        if (this.panel) {
            this.panel.webview.postMessage({
                type: 'scrollToTask',
                taskId: taskId
            });
        }
    }
    
    private updatePanel(state: AgentState) {
        if (this.panel) {
            const config = vscode.workspace.getConfiguration('mini-swe-agent');
            this.panel.webview.postMessage({
                type: 'stateUpdate',
                state: {
                    ...state,
                    toolConfig: {
                        strategyEnabled: config.get<boolean>('strategyMode.enabled', true),
                        profilingEnabled: config.get<boolean>('profiling.enabled', false),
                        profilingType: config.get<string>('profiling.type', 'profiling')
                    }
                }
            });
        }
    }
    
    private getHtmlForWebview(webview: vscode.Webview): string {
        return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>GEAK-AGENT Chat</title>
    <style>
        * {
            box-sizing: border-box;
            margin: 0;
            padding: 0;
        }
        
        body {
            color: var(--vscode-foreground);
            font-family: var(--vscode-font-family);
            font-size: var(--vscode-font-size);
            background: var(--vscode-editor-background);
        }
        
        /* ===== Top Task Bar ===== */
        .task-bar {
            position: sticky;
            top: 0;
            z-index: 200;
            display: flex;
            align-items: center;
            justify-content: space-between;
            padding: 10px 20px;
            background: var(--vscode-titleBar-activeBackground, var(--vscode-editor-background));
            border-bottom: 2px solid var(--vscode-panel-border);
        }
        .task-bar-left {
            display: flex;
            align-items: center;
            gap: 12px;
        }
        .task-bar-icon {
            font-size: 20px;
        }
        .task-bar-title {
            font-size: 14px;
            font-weight: 600;
            color: var(--vscode-foreground);
        }
        .task-bar-title strong {
            color: var(--vscode-foreground);
        }
        .task-bar-right {
            display: flex;
            align-items: center;
            gap: 10px;
        }
        .achievement-badge {
            padding: 4px 14px;
            border-radius: 14px;
            font-size: 11px;
            font-weight: 600;
        }
        .achievement-badge.current {
            background: rgba(76, 175, 80, 0.15);
            color: var(--vscode-charts-green, #4caf50);
            border: 1px solid var(--vscode-charts-green, #4caf50);
        }
        .achievement-badge.target {
            background: rgba(233, 30, 99, 0.15);
            color: #e91e63;
            border: 1px solid #e91e63;
        }
        
        /* ===== Mode Switch ===== */
        .mode-switch {
            display: flex;
            border-radius: 16px;
            overflow: hidden;
            border: 1px solid var(--vscode-panel-border);
            background: var(--vscode-input-background);
        }
        .mode-switch-btn {
            padding: 5px 14px;
            font-size: 11px;
            font-weight: 600;
            border: none;
            cursor: pointer;
            transition: all 0.2s;
            color: var(--vscode-descriptionForeground);
            background: transparent;
            white-space: nowrap;
        }
        .mode-switch-btn:hover {
            color: var(--vscode-foreground);
        }
        .mode-switch-btn.active {
            background: var(--vscode-button-background);
            color: var(--vscode-button-foreground);
        }
        
        /* ===== Main Layout ===== */
        .main-layout {
            display: flex;
            gap: 0;
            height: calc(100vh - 52px);
            overflow: hidden;
        }
        
        /* ===== Left Panel (Strategies + NL Input) ===== */
        .left-panel {
            width: 380px;
            min-width: 320px;
            max-width: 420px;
            border-right: 1px solid var(--vscode-panel-border);
            background: var(--vscode-sideBar-background, var(--vscode-editor-background));
            display: flex;
            flex-direction: column;
            overflow-y: auto;
        }
        
        /* Auto mode hides left panel and vibe-only toolbar items */
        body.auto-mode .left-panel { display: none; }
        body.auto-mode .right-panel { flex: 1; }
        body.auto-mode .toolbar-actions { display: none; }
        body.auto-mode .mode-badge { display: none; }
        body.auto-mode .user-interaction-btns { display: none; }
        
        .panel-section {
            padding: 16px;
            border-bottom: 1px solid var(--vscode-panel-border);
        }
        
        .panel-section-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            margin-bottom: 12px;
        }
        
        .panel-section-title {
            font-size: 12px;
            font-weight: 700;
            text-transform: uppercase;
            letter-spacing: 1px;
            color: var(--vscode-foreground);
            display: flex;
            align-items: center;
            gap: 8px;
        }
        
        .panel-section-title .icon {
            font-size: 14px;
        }
        
        /* ===== Optimization Strategies ===== */
        .optimization-list {
            display: flex;
            flex-direction: column;
            gap: 8px;
            max-height: 450px;
            overflow-y: auto;
        }
        
        .opt-item {
            display: flex;
            align-items: flex-start;
            gap: 10px;
            padding: 12px;
            background: var(--vscode-editor-background);
            border: 1px solid var(--vscode-panel-border);
            border-radius: 8px;
            cursor: pointer;
            transition: all 0.2s ease;
        }
        
        .opt-item:hover {
            background: var(--vscode-list-hoverBackground);
            border-color: var(--vscode-focusBorder);
        }
        
        .opt-item.high-priority {
            border-left: 3px solid #ffa500;
        }
        
        .opt-item.disabled {
            opacity: 0.5;
            cursor: not-allowed;
        }
        
        .opt-checkbox {
            margin-top: 3px;
            accent-color: var(--vscode-charts-green, #4caf50);
            cursor: pointer;
        }
        
        .opt-checkbox:disabled {
            cursor: not-allowed;
        }
        
        .opt-content {
            flex: 1;
            min-width: 0;
        }
        
        .opt-header {
            display: flex;
            align-items: center;
            gap: 8px;
            margin-bottom: 4px;
            flex-wrap: wrap;
        }
        
        .opt-name {
            font-weight: 600;
            font-size: 12px;
            color: var(--vscode-foreground);
        }
        
        .priority-tag {
            padding: 1px 6px;
            font-size: 9px;
            font-weight: 700;
            color: #ff4444;
            background: rgba(255, 68, 68, 0.1);
            border: 1px solid #ff4444;
            border-radius: 3px;
            text-transform: uppercase;
        }
        
        .status-tag {
            padding: 2px 8px;
            font-size: 9px;
            font-weight: 600;
            border-radius: 10px;
            text-transform: uppercase;
        }
        
        .status-tag.pending { background: var(--vscode-charts-yellow, #e6a817); color: var(--vscode-editor-background); }
        .status-tag.exploring { background: var(--vscode-charts-blue, #2196f3); color: #fff; }
        .status-tag.successful { background: var(--vscode-charts-green, #4caf50); color: #fff; }
        .status-tag.failed { background: var(--vscode-charts-red, #f44336); color: #fff; }
        .status-tag.partial { background: var(--vscode-charts-orange, #ff9800); color: var(--vscode-editor-background); }
        .status-tag.combined { background: var(--vscode-charts-purple, #9c27b0); color: #fff; }
        .status-tag.skipped { background: var(--vscode-descriptionForeground, #607d8b); color: var(--vscode-editor-background); }
        .status-tag.baseline { background: var(--vscode-descriptionForeground, #455a64); color: var(--vscode-editor-background); }
        
        .opt-desc {
            font-size: 11px;
            color: var(--vscode-descriptionForeground);
            line-height: 1.4;
            word-break: break-word;
        }
        
        .opt-expected {
            font-size: 10px;
            color: var(--vscode-charts-green, #4caf50);
            margin-top: 4px;
        }
        
        .opt-result {
            margin-top: 4px;
            font-size: 10px;
            padding: 4px 8px;
            background: var(--vscode-textBlockQuote-background);
            border-left: 2px solid var(--vscode-textBlockQuote-border);
            color: var(--vscode-descriptionForeground);
            font-style: italic;
        }
        
        .opt-actions {
            display: flex;
            gap: 6px;
            margin-top: 10px;
        }
        
        .opt-actions button {
            flex: 1;
            padding: 6px 10px;
            font-size: 11px;
            font-weight: 600;
            border-radius: 6px;
            transition: all 0.2s;
        }
        
        .refresh-btn {
            padding: 4px 10px !important;
            font-size: 12px !important;
            background: transparent !important;
            border: 1px solid var(--vscode-panel-border) !important;
            color: var(--vscode-foreground) !important;
            border-radius: 6px !important;
            cursor: pointer;
            transition: all 0.2s;
        }
        
        .refresh-btn:hover {
            background: var(--vscode-list-hoverBackground) !important;
            border-color: var(--vscode-focusBorder) !important;
        }
        
        .empty-strategies {
            text-align: center;
            padding: 24px 16px;
            color: var(--vscode-descriptionForeground);
            font-size: 12px;
        }
        
        /* ===== Strategy Selection (waiting mode) ===== */
        .strategy-select-section {
            margin-top: 12px;
            padding: 12px;
            background: var(--vscode-textBlockQuote-background);
            border: 1px solid var(--vscode-charts-yellow, #e6a817);
            border-radius: 8px;
        }
        
        .strategy-select-title {
            font-size: 12px;
            font-weight: 600;
            color: var(--vscode-charts-yellow, #e6a817);
            margin-bottom: 8px;
        }
        
        .strategy-select-item {
            padding: 10px;
            margin-bottom: 6px;
            border-radius: 6px;
            border: 1px solid var(--vscode-panel-border);
            background: var(--vscode-editor-background);
            cursor: pointer;
            transition: all 0.2s;
        }
        
        .strategy-select-item:hover {
            background: var(--vscode-list-hoverBackground);
        }
        
        .strategy-select-item.selected {
            border-color: var(--vscode-focusBorder);
            background: var(--vscode-list-activeSelectionBackground);
        }
        
        .strategy-select-item.recommended {
            border-color: var(--vscode-charts-green, #4caf50);
        }
        
        .strategy-select-item .s-title {
            font-weight: 600;
            font-size: 12px;
            color: var(--vscode-foreground);
            display: flex;
            align-items: center;
            gap: 6px;
        }
        
        .strategy-select-item .s-desc {
            font-size: 11px;
            color: var(--vscode-descriptionForeground);
            margin-top: 4px;
        }
        
        .strategy-select-item .s-reason {
            font-size: 10px;
            color: var(--vscode-descriptionForeground);
            font-style: italic;
            margin-top: 2px;
        }
        
        .strategy-select-btns {
            display: flex;
            gap: 8px;
            margin-top: 10px;
        }
        
        .strategy-select-btns button {
            flex: 1;
            padding: 8px;
            font-size: 12px;
            font-weight: 600;
            border-radius: 6px;
        }
        
        /* ===== Natural Language Input ===== */
        .nl-input-section {
            padding: 16px;
        }
        
        .nl-input-dot {
            display: inline-block;
            width: 8px;
            height: 8px;
            border-radius: 50%;
            background: var(--vscode-descriptionForeground);
            margin-right: 8px;
        }
        
        .nl-input-label {
            font-size: 12px;
            font-weight: 700;
            text-transform: uppercase;
            letter-spacing: 1px;
            color: var(--vscode-foreground);
            margin-bottom: 12px;
            display: flex;
            align-items: center;
        }
        
        .nl-textarea {
            width: 100%;
            min-height: 80px;
            padding: 12px;
            background: var(--vscode-input-background);
            border: 1px solid var(--vscode-input-border);
            border-radius: 8px;
            color: var(--vscode-input-foreground);
            font-family: var(--vscode-font-family);
            font-size: 13px;
            resize: vertical;
            line-height: 1.5;
        }
        
        .nl-textarea::placeholder {
            color: var(--vscode-input-placeholderForeground);
        }
        
        .nl-textarea:focus {
            outline: none;
            border-color: var(--vscode-focusBorder);
        }
        
        .nl-hint {
            margin-top: 6px;
            font-size: 11px;
            color: var(--vscode-descriptionForeground);
            line-height: 1.5;
        }
        
        .nl-send-btn {
            width: 100%;
            margin-top: 12px;
            padding: 10px 16px;
            font-size: 13px;
            font-weight: 600;
            background: var(--vscode-button-background);
            color: var(--vscode-button-foreground);
            border: none;
            border-radius: 8px;
            cursor: pointer;
            transition: all 0.2s;
        }
        
        .nl-send-btn:hover {
            background: var(--vscode-button-hoverBackground);
            transform: translateY(-1px);
        }
        
        .nl-quick-actions {
            margin-top: 12px;
        }
        
        .nl-quick-label {
            font-size: 10px;
            color: var(--vscode-descriptionForeground);
            margin-bottom: 6px;
        }
        
        .nl-quick-btns {
            display: flex;
            flex-wrap: wrap;
            gap: 6px;
        }
        
        .nl-quick-btn {
            padding: 4px 10px;
            font-size: 11px;
            background: var(--vscode-editor-background);
            border: 1px solid var(--vscode-panel-border);
            color: var(--vscode-descriptionForeground);
            border-radius: 14px;
            cursor: pointer;
            transition: all 0.2s;
        }
        
        .nl-quick-btn:hover {
            background: var(--vscode-list-hoverBackground);
            color: var(--vscode-foreground);
        }
        
        .nl-return-section {
            margin-top: 12px;
            padding-top: 10px;
            border-top: 1px solid var(--vscode-panel-border);
        }
        
        .nl-return-label {
            font-size: 10px;
            color: var(--vscode-descriptionForeground);
            margin-bottom: 6px;
        }
        
        .nl-return-btn {
            padding: 6px 14px;
            font-size: 11px;
            background: var(--vscode-editor-background);
            border: 1px solid var(--vscode-panel-border);
            color: var(--vscode-descriptionForeground);
            border-radius: 6px;
            cursor: pointer;
            transition: all 0.2s;
        }
        
        .nl-return-btn:hover {
            background: var(--vscode-list-hoverBackground);
            color: var(--vscode-foreground);
        }
        
        /* ===== Right Panel (Agent Conversation) ===== */
        .right-panel {
            flex: 1;
            display: flex;
            flex-direction: column;
            background: var(--vscode-editor-background);
            overflow: hidden;
        }
        
        .conversation-header {
            padding: 14px 20px;
            border-bottom: 1px solid var(--vscode-panel-border);
            display: flex;
            align-items: center;
            gap: 10px;
        }
        
        .conversation-header-icon {
            font-size: 16px;
        }
        
        .conversation-header-title {
            font-size: 13px;
            font-weight: 600;
            color: var(--vscode-foreground);
        }
        
        .toolbar {
            position: sticky;
            top: 0;
            padding: 10px 20px;
            background: var(--vscode-editor-background);
            backdrop-filter: blur(8px);
            border-bottom: 1px solid var(--vscode-panel-border);
            z-index: 100;
            display: flex;
            justify-content: space-between;
            align-items: center;
        }
        
        .status-info {
            display: flex;
            gap: 14px;
            align-items: center;
        }
        
        .status-badge {
            padding: 4px 12px;
            border-radius: 12px;
            font-size: 10px;
            font-weight: 600;
            text-transform: uppercase;
            letter-spacing: 0.5px;
        }
        
        .status-badge.running {
            background: rgba(76, 175, 80, 0.15);
            color: var(--vscode-charts-green, #4caf50);
            border: 1px solid var(--vscode-charts-green, #4caf50);
        }
        
        .status-badge.waiting {
            background: rgba(255, 193, 7, 0.15);
            color: var(--vscode-charts-yellow, #ffc107);
            border: 1px solid var(--vscode-charts-yellow, #ffc107);
        }
        
        .metric {
            font-size: 11px;
            color: var(--vscode-descriptionForeground);
        }
        
        .metric span {
            color: var(--vscode-foreground);
            font-weight: 600;
        }
        
        .mode-badge {
            padding: 4px 10px;
            background: var(--vscode-badge-background);
            color: var(--vscode-badge-foreground);
            border-radius: 10px;
            font-size: 10px;
            font-weight: 600;
            text-transform: uppercase;
        }
        
        .toolbar-actions {
            display: flex;
            gap: 6px;
        }
        
        .toolbar-actions button {
            padding: 4px 10px;
            font-size: 11px;
            background: var(--vscode-button-secondaryBackground);
            border: 1px solid var(--vscode-panel-border);
            color: var(--vscode-button-secondaryForeground);
            border-radius: 4px;
            cursor: pointer;
            transition: all 0.15s;
        }
        
        .toolbar-actions button:hover {
            background: var(--vscode-button-secondaryHoverBackground);
            color: var(--vscode-foreground);
        }
        
        button {
            padding: 6px 12px;
            font-size: 12px;
            background: var(--vscode-button-background, #0e639c);
            color: var(--vscode-button-foreground, #fff);
            border: none;
            border-radius: 4px;
            cursor: pointer;
        }
        
        button:hover {
            background: var(--vscode-button-hoverBackground, #1177bb);
        }
        
        button:disabled {
            opacity: 0.4;
            cursor: not-allowed;
        }
        
        button.secondary {
            background: transparent;
            border: 1px solid var(--vscode-panel-border);
            color: var(--vscode-descriptionForeground);
        }
        
        button.secondary:hover {
            background: var(--vscode-list-hoverBackground);
            color: var(--vscode-foreground);
        }
        
        .messages-container {
            padding: 16px 20px;
            flex: 1;
            overflow-y: auto;
            display: flex;
            flex-direction: column;
        }
        
        .task-separator {
            margin: 20px 0;
            padding: 10px 14px;
            background: var(--vscode-textBlockQuote-background);
            border-left: 3px solid var(--vscode-charts-purple, #9c27b0);
            border-radius: 4px;
        }
        
        .task-header {
            display: flex;
            justify-content: space-between;
            align-items: center;
        }
        
        .task-badge {
            font-size: 10px;
            font-weight: 700;
            text-transform: uppercase;
            color: var(--vscode-charts-purple, #ce93d8);
            letter-spacing: 0.5px;
        }
        
        .task-title {
            font-size: 13px;
            font-weight: 600;
            color: var(--vscode-foreground);
        }
        
        .task-time {
            font-size: 10px;
            color: var(--vscode-descriptionForeground);
        }
        
        /* ===== Messages ===== */
        .message {
            margin-bottom: 16px;
            padding: 14px 16px;
            border-radius: 10px;
            border: 1px solid var(--vscode-panel-border);
            transition: all 0.2s;
            background: var(--vscode-editor-background);
        }
        
        .message:hover {
            border-color: var(--vscode-focusBorder);
        }
        
        .message.agent-message {
            border-left: 3px solid var(--vscode-charts-green, #4caf50);
        }
        
        .message.user-message {
            border-left: 3px solid var(--vscode-charts-blue, #2196f3);
        }
        
        .message.observation-message {
            border-left: 3px solid var(--vscode-descriptionForeground);
        }
        
        .message-header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            margin-bottom: 10px;
        }
        
        .role-badge {
            font-size: 11px;
            font-weight: 700;
            padding: 3px 10px;
            border-radius: 4px;
            text-transform: uppercase;
            letter-spacing: 0.3px;
        }
        
        .role-badge.user {
            background: rgba(33, 150, 243, 0.15);
            color: #64b5f6;
        }
        
        .role-badge.agent {
            background: rgba(76, 175, 80, 0.15);
            color: #81c784;
        }
        
        .role-badge.observation {
            background: rgba(96, 125, 139, 0.2);
            color: #90a4ae;
        }
        
        .step-info {
            font-size: 10px;
            color: var(--vscode-descriptionForeground);
        }
        
        .message-content {
            line-height: 1.6;
            color: var(--vscode-foreground);
            font-size: 13px;
        }
        
        /* ===== User Interaction Buttons ===== */
        .user-interaction-btns {
            display: flex;
            gap: 8px;
            margin-top: 12px;
            padding-top: 10px;
            border-top: 1px solid var(--vscode-panel-border);
        }
        
        .user-interact-btn {
            display: flex;
            align-items: center;
            justify-content: center;
            gap: 6px;
            padding: 8px 16px;
            font-size: 12px;
            font-weight: 600;
            border-radius: 6px;
            cursor: pointer;
            transition: all 0.2s;
            flex: 1;
        }
        
        .user-interact-btn.approve {
            background: rgba(76, 175, 80, 0.12);
            color: #4caf50;
            border: 1px solid rgba(76, 175, 80, 0.3);
        }
        .user-interact-btn.approve:hover {
            background: rgba(76, 175, 80, 0.25);
        }
        
        .user-interact-btn.reject {
            background: rgba(244, 67, 54, 0.12);
            color: #f44336;
            border: 1px solid rgba(244, 67, 54, 0.3);
        }
        .user-interact-btn.reject:hover {
            background: rgba(244, 67, 54, 0.25);
        }
        
        .user-interact-btn.ask {
            background: rgba(158, 158, 158, 0.1);
            color: #9e9e9e;
            border: 1px solid rgba(158, 158, 158, 0.2);
        }
        .user-interact-btn.ask:hover {
            background: rgba(158, 158, 158, 0.2);
        }
        
        .user-interact-btn.edit {
            background: rgba(255, 152, 0, 0.12);
            color: #ff9800;
            border: 1px solid rgba(255, 152, 0, 0.3);
        }
        .user-interact-btn.edit:hover {
            background: rgba(255, 152, 0, 0.25);
        }
        
        /* ===== Thought Section ===== */
        .thought-section {
            margin-bottom: 12px;
            padding: 10px 14px;
            background: rgba(33, 150, 243, 0.04);
            border-left: 3px solid #2196f3;
            border-radius: 4px;
        }
        
        .thought-label {
            font-size: 11px;
            font-weight: 700;
            color: #ffc107;
            margin-bottom: 6px;
        }
        
        /* ===== Action Section ===== */
        .action-section {
            margin-top: 12px;
            border: 1px solid var(--vscode-panel-border);
            border-radius: 8px;
            overflow: hidden;
        }
        
        .action-label {
            display: flex;
            justify-content: space-between;
            align-items: center;
            padding: 8px 14px;
            background: var(--vscode-textBlockQuote-background);
            border-bottom: 1px solid var(--vscode-panel-border);
            font-size: 11px;
            font-weight: 700;
            text-transform: uppercase;
            color: var(--vscode-charts-orange, #ff9800);
        }
        
        .action-status {
            display: flex;
            align-items: center;
            gap: 6px;
            font-size: 10px;
        }
        
        .action-status.pending {
            color: var(--vscode-charts-yellow, #ffc107);
        }
        
        .code-block {
            background: var(--vscode-textCodeBlock-background);
        }
        
        .code-header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            padding: 6px 14px;
            background: var(--vscode-editor-inactiveSelectionBackground);
            font-size: 11px;
            color: var(--vscode-descriptionForeground);
        }
        
        .copy-btn {
            padding: 2px 8px;
            font-size: 10px;
            background: transparent;
            border: 1px solid var(--vscode-panel-border);
            color: var(--vscode-descriptionForeground);
            border-radius: 3px;
            cursor: pointer;
        }
        
        .copy-btn:hover {
            background: var(--vscode-list-hoverBackground);
        }
        
        .code-block pre {
            padding: 12px 14px;
            margin: 0;
            overflow-x: auto;
        }
        
        .code-block code {
            font-family: var(--vscode-editor-font-family, 'Cascadia Code', 'Fira Code', 'Consolas', monospace);
            font-size: 13px;
            line-height: 1.6;
            color: var(--vscode-foreground);
        }
        
        /* ===== Action Controls (for AGENT proposed actions) ===== */
        .action-controls {
            display: flex;
            gap: 8px;
            padding: 12px 14px;
            background: var(--vscode-editor-background);
        }
        
        .action-controls button {
            flex: 1;
            display: flex;
            align-items: center;
            justify-content: center;
            gap: 6px;
            padding: 8px 14px;
            font-weight: 600;
            border-radius: 6px;
            font-size: 12px;
        }
        
        .approve-btn {
            background: rgba(76, 175, 80, 0.15);
            color: #4caf50;
            border: 1px solid rgba(76, 175, 80, 0.3);
        }
        
        .approve-btn:hover {
            background: rgba(76, 175, 80, 0.3);
        }
        
        .reject-btn {
            background: rgba(244, 67, 54, 0.12);
            color: #f44336;
            border: 1px solid rgba(244, 67, 54, 0.3);
        }
        
        .reject-btn:hover {
            background: rgba(244, 67, 54, 0.25);
        }
        
        .edit-btn {
            background: rgba(255, 152, 0, 0.12);
            color: #ff9800;
            border: 1px solid rgba(255, 152, 0, 0.3);
        }
        
        .edit-btn:hover {
            background: rgba(255, 152, 0, 0.25);
        }
        
        .action-result {
            display: flex;
            align-items: center;
            gap: 8px;
            padding: 8px 12px;
            border-radius: 6px;
            font-size: 12px;
            width: 100%;
        }
        
        .action-result.approved {
            background: rgba(76, 175, 80, 0.1);
            color: #4caf50;
            border: 1px solid rgba(76, 175, 80, 0.2);
        }
        
        .action-result.rejected {
            background: rgba(244, 67, 54, 0.1);
            color: #f44336;
            border: 1px solid rgba(244, 67, 54, 0.2);
        }
        
        .action-result.auto-approved {
            background: rgba(255, 193, 7, 0.1);
            color: #ffc107;
            border: 1px solid rgba(255, 193, 7, 0.2);
        }
        
        .output-section pre {
            padding: 12px;
            background: var(--vscode-textCodeBlock-background);
            border-radius: 6px;
            overflow-x: auto;
            font-family: var(--vscode-editor-font-family, 'Consolas', monospace);
            font-size: 13px;
            color: var(--vscode-foreground);
        }
        
        /* ===== Progress Bar ===== */
        .progress-section {
            padding: 14px 20px;
            background: var(--vscode-textBlockQuote-background);
            border: 1px solid var(--vscode-panel-border);
            border-radius: 8px;
            margin: 12px 20px;
        }
        
        .progress-header {
            display: flex;
            align-items: center;
            gap: 8px;
            margin-bottom: 8px;
            font-size: 12px;
            font-weight: 600;
            color: var(--vscode-charts-green, #4caf50);
        }
        
        .progress-bar-bg {
            height: 8px;
            background: var(--vscode-editor-inactiveSelectionBackground);
            border-radius: 4px;
            overflow: hidden;
            margin-bottom: 8px;
        }
        
        .progress-bar-fill {
            height: 100%;
            background: var(--vscode-charts-green, #4caf50);
            border-radius: 4px;
            transition: width 0.5s ease;
        }
        
        .progress-stats {
            display: flex;
            justify-content: space-between;
            font-size: 10px;
            color: var(--vscode-descriptionForeground);
        }
        
        .progress-stats span {
            display: flex;
            align-items: center;
            gap: 4px;
        }
        
        /* ===== Empty & Task Input States ===== */
        .empty-state {
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            text-align: center;
            padding: 60px 20px;
            color: var(--vscode-descriptionForeground);
        }
        
        .empty-state-icon {
            font-size: 64px;
            margin-bottom: 16px;
        }
        
        .task-input-area {
            padding: 40px 20px;
            max-width: 900px;
            margin: 0 auto;
        }
        
        .task-input-card {
            background: var(--vscode-editor-background);
            border: 1px solid var(--vscode-panel-border);
            border-radius: 12px;
            padding: 32px;
        }
        
        .task-input-card h2 {
            margin: 0 0 10px 0;
            font-size: 22px;
            color: var(--vscode-foreground);
        }
        
        .task-input-card .hint {
            margin: 0 0 20px 0;
            color: var(--vscode-descriptionForeground);
            font-size: 13px;
        }
        
        #task-input {
            width: 100%;
            padding: 12px;
            border: 1px solid var(--vscode-input-border);
            background: var(--vscode-input-background);
            color: var(--vscode-input-foreground);
            font-family: var(--vscode-font-family);
            font-size: 14px;
            line-height: 1.5;
            resize: vertical;
            margin-bottom: 16px;
            border-radius: 8px;
        }
        
        #task-input:focus {
            outline: none;
            border-color: var(--vscode-focusBorder);
        }
        
        #start-task-btn {
            width: 100%;
            padding: 12px 24px;
            font-size: 15px;
            font-weight: 600;
            background: var(--vscode-button-background);
            color: var(--vscode-button-foreground);
            border: none;
            cursor: pointer;
            border-radius: 8px;
        }
        
        #start-task-btn:hover {
            background: var(--vscode-button-hoverBackground);
        }
        
        #start-task-btn:disabled {
            opacity: 0.5;
            cursor: not-allowed;
        }
        
        .task-examples {
            margin-top: 20px;
            padding-top: 20px;
            border-top: 1px solid var(--vscode-panel-border);
            color: var(--vscode-descriptionForeground);
            font-size: 12px;
            line-height: 1.8;
        }
        
        .task-examples strong {
            display: block;
            margin-bottom: 8px;
            color: var(--vscode-foreground);
        }
        
        /* ===== Collapse Styles ===== */
        .message-preview, .message-full, .thought-preview, .thought-full {
            white-space: pre-wrap;
            word-wrap: break-word;
        }
        
        .expand-btn {
            margin-top: 8px;
            padding: 3px 10px;
            font-size: 10px;
            background: transparent;
            border: 1px solid var(--vscode-panel-border);
            cursor: pointer;
            color: var(--vscode-textLink-foreground);
            border-radius: 3px;
        }
        
        .expand-btn:hover {
            background: var(--vscode-list-hoverBackground);
        }
        
        .thought-collapsed {
            position: relative;
        }
        
        /* ===== Scrollbar ===== */
        ::-webkit-scrollbar {
            width: 6px;
        }
        ::-webkit-scrollbar-track {
            background: transparent;
        }
        ::-webkit-scrollbar-thumb {
            background: rgba(255,255,255,0.1);
            border-radius: 3px;
        }
        ::-webkit-scrollbar-thumb:hover {
            background: rgba(255,255,255,0.2);
        }
    </style>
</head>
<body>
    <!-- ===== Task Bar ===== -->
    <div class="task-bar">
        <div class="task-bar-left">
            <span class="task-bar-icon">⚙️</span>
            <span class="task-bar-title"><strong>Task:</strong> <span id="task-bar-desc">GEAK-AGENT</span></span>
        </div>
        <div class="task-bar-right">
            <span class="achievement-badge current" id="achievement-current">Idle</span>
            <span class="achievement-badge target" id="achievement-target">Target: --</span>
        </div>
    </div>
    
    <!-- ===== Main Layout ===== -->
    <div class="main-layout">
        <!-- ===== Left Panel ===== -->
        <div class="left-panel">
            <!-- Optimization Strategies -->
            <div class="panel-section" id="optimization-panel-section">
                <div class="panel-section-header">
                    <div class="panel-section-title">
                        <span class="icon">🎯</span> OPTIMIZATION STRATEGIES
                    </div>
                    <div style="display: flex; gap: 4px;">
                        <button class="refresh-btn" onclick="refreshStrategies()" title="Refresh strategies (clears stale data)">↻</button>
                    </div>
                </div>
                <div id="optimization-list" class="optimization-list">
                    <div class="empty-strategies">No strategies loaded yet. Start the agent to generate strategies.</div>
                </div>
                <div class="opt-actions" id="opt-actions-bar" style="display: none;">
                    <button id="explore-selected-btn" onclick="exploreSelected()" disabled style="background: rgba(244,67,54,0.15); color: #f44336; border: 1px solid rgba(244,67,54,0.3);">🔴 Set High Priority (0)</button>
                </div>
                
                <!-- Strategy Selection (shown when waiting) -->
                <div id="strategy-select-section" class="strategy-select-section" style="display: none;">
                    <div class="strategy-select-title">⚡ Choose a Strategy</div>
                    <div id="strategy-select-list"></div>
                    <div class="strategy-select-btns">
                        <button onclick="confirmStrategySelect()" style="background: rgba(76,175,80,0.15); color: #4caf50; border: 1px solid rgba(76,175,80,0.3);">✓ Confirm</button>
                        <button onclick="skipStrategySelect()" class="secondary">→ Let LLM Choose</button>
                    </div>
                </div>
            </div>
            
            <!-- Natural Language Input -->
            <div class="nl-input-section">
                <div class="nl-input-label">
                    <span class="nl-input-dot"></span> Natural Language Input
                </div>
                <textarea class="nl-textarea" id="nl-input" placeholder="Guide the optimization with natural language...&#10;&#10;e.g., &quot;Focus on memory bandwidth&quot; or&#10;&quot;Try vectorized operations instead&quot;"></textarea>
                <button class="nl-send-btn" onclick="sendNLInstruction()">Send Instruction</button>
                
                <div class="nl-quick-actions">
                    <div class="nl-quick-label">Quick Actions:</div>
                    <div class="nl-quick-btns">
                        <button class="nl-quick-btn" onclick="setNLQuick('Skip Strategy')">Skip Strategy</button>
                        <button class="nl-quick-btn" onclick="setNLQuick('Pause Agent')">Pause Agent</button>
                        <button class="nl-quick-btn" onclick="setNLQuick('View Full Code')">View Full Code</button>
                    </div>
                </div>
                
                <div class="nl-return-section">
                    <div class="nl-return-label">Return to:</div>
                    <button class="nl-return-btn" onclick="returnToGenerate()">← Generate Kernel Mode</button>
                </div>
            </div>
        </div>
        
        <!-- ===== Right Panel (Agent Conversation) ===== -->
        <div class="right-panel">
            <div class="conversation-header">
                <span class="conversation-header-icon">🤖</span>
                <span class="conversation-header-title">Agent Conversation</span>
            </div>
            
            <div class="toolbar">
                <div class="status-info">
                    <span class="status-badge" id="status-badge">idle</span>
                    <span class="metric">Step: <span id="current-step">0</span></span>
                    <span class="metric">Cost: <span id="total-cost">$0.00</span></span>
                    <span class="mode-badge" id="mode-badge">confirm</span>
                </div>
                <div class="toolbar-actions">
                    <button onclick="setMode('confirm')">Confirm</button>
                    <button onclick="setMode('yolo')">YOLO</button>
                    <button onclick="setMode('human')">Human</button>
                </div>
            </div>
            
            <!-- Progress Section -->
            <div class="progress-section" id="progress-section" style="display: none;">
                <div class="progress-header">
                    <span>📊</span> Progress: <span id="progress-label">Strategy 1/3</span>
                </div>
                <div class="progress-bar-bg">
                    <div class="progress-bar-fill" id="progress-bar-fill" style="width: 0%;"></div>
                </div>
                <div class="progress-stats">
                    <span>Current: <strong id="progress-current">+0%</strong></span>
                    <span>Target: <strong id="progress-target">+30%</strong></span>
                    <span>Steps: <strong id="progress-steps">0</strong></span>
                    <span>Time: <strong id="progress-time">0m 0s</strong></span>
                </div>
            </div>
            
            <!-- Auto Mode Content (shown when auto mode is active) -->
            <div class="task-input-area" id="auto-mode-area" style="display: none;">
                <div class="task-input-card">
                    <h2>🚀 Auto Mode</h2>
                    <p class="hint">Right-click on any kernel function in the editor and select <strong>"GEAK: Optimize This Kernel"</strong> to start end-to-end optimization automatically.</p>
                    <div style="padding: 20px; text-align: center; border: 1px dashed var(--vscode-panel-border); border-radius: 8px; margin: 16px 0;">
                        <div style="font-size: 48px; margin-bottom: 12px;">🎯</div>
                        <p style="color: var(--vscode-foreground); font-weight: 600; margin-bottom: 8px;">Select Kernel → Right-Click → Optimize</p>
                        <p style="color: var(--vscode-descriptionForeground); font-size: 12px;">The agent will run in YOLO mode, automatically analyzing, optimizing, benchmarking and outputting results.</p>
                    </div>
                    <div style="margin-top: 16px; padding: 12px; background: var(--vscode-textBlockQuote-background); border-radius: 8px; border-left: 3px solid var(--vscode-charts-blue, #2196f3);">
                        <p style="font-size: 12px; font-weight: 600; margin-bottom: 6px; color: var(--vscode-foreground);">How it works:</p>
                        <ol style="font-size: 12px; color: var(--vscode-descriptionForeground); padding-left: 20px; line-height: 1.8;">
                            <li>Open the source file containing the kernel</li>
                            <li>Select the kernel function name or place cursor on it</li>
                            <li>Right-click → <strong>GEAK: Optimize This Kernel</strong></li>
                            <li>Agent auto-runs: analyze → strategize → optimize → benchmark → report</li>
                        </ol>
                    </div>
                    <div id="auto-mode-results" style="margin-top: 16px; display: none;">
                        <div style="font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; margin-bottom: 8px; color: var(--vscode-foreground);">📊 Results</div>
                        <div id="auto-mode-results-content" style="padding: 12px; background: var(--vscode-textCodeBlock-background); border-radius: 8px; font-family: var(--vscode-editor-font-family); font-size: 13px; color: var(--vscode-foreground); white-space: pre-wrap;"></div>
                    </div>
                </div>
            </div>
            
            <!-- Task input area (shown when idle with no messages in vibe mode) -->
            <div class="task-input-area" id="task-input-area" style="display: none;">
                <div class="task-input-card">
                    <h2>🚀 Start New Task</h2>
                    <p class="hint">Describe what you want the agent to help you with</p>
                    <textarea 
                        id="task-input" 
                        placeholder="e.g., Fix the bug in user_auth.py that causes login failures..."
                        rows="6"
                    ></textarea>
                    <button id="start-task-btn">▶ Start Agent</button>
                    <div class="task-examples">
                        <strong>Examples:</strong>
                        • Optimize the device_binary_search function in the kernel<br>
                        • Add error handling to the API endpoints<br>
                        • Write unit tests for the authentication module
                    </div>
                </div>
            </div>
            
            <!-- Messages container (shown when agent is running or has history) -->
            <div class="messages-container" id="messages-container" style="display: none;">
            </div>
            
            <!-- Empty state (fallback) -->
            <div class="empty-state" id="empty-state">
                <div class="empty-state-icon">🤖</div>
                <p><strong>GEAK-AGENT</strong></p>
                <p>Click "Show Full Chat" to start a new task</p>
            </div>
        </div>
    </div>
    
    <script>
        const vscode = acquireVsCodeApi();
        let currentState = null;
        let selectedStrategyId = null;
        let selectedOptimizationIndices = new Set();
        let agentStartTime = null;
        let currentUIMode = 'vibe'; // 'vibe' or 'auto'
        
        // ===== UI Mode Switching =====
        function switchUIMode(mode) {
            currentUIMode = mode;
            
            // Update toggle buttons
            document.getElementById('mode-vibe-btn').classList.toggle('active', mode === 'vibe');
            document.getElementById('mode-auto-btn').classList.toggle('active', mode === 'auto');
            
            // Toggle body class for CSS-driven layout changes
            if (mode === 'auto') {
                document.body.classList.add('auto-mode');
            } else {
                document.body.classList.remove('auto-mode');
            }
            
            // Re-render areas based on mode
            if (currentState) {
                updateUIAreas(currentState);
            }
        }
        
        window.addEventListener('message', event => {
            const message = event.data;
            if (message.type === 'stateUpdate') {
                currentState = message.state;
                updateUI(message.state);
            } else if (message.type === 'scrollToTask') {
                scrollToTask(message.taskId);
            }
        });
        
        // Task input button handler
        document.getElementById('start-task-btn').addEventListener('click', () => {
            const taskInput = document.getElementById('task-input');
            const task = taskInput.value.trim();
            if (!task) {
                return;
            }
            
            vscode.postMessage({
                command: 'startTask',
                task: task
            });
            
            document.getElementById('start-task-btn').disabled = true;
            document.getElementById('start-task-btn').textContent = '⏳ Starting...';
        });
        
        // Support Ctrl+Enter to submit
        document.getElementById('task-input').addEventListener('keydown', (e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                document.getElementById('start-task-btn').click();
            }
        });
        
        function updateUI(state) {
            // Update toolbar
            const statusBadge = document.getElementById('status-badge');
            statusBadge.textContent = state.status;
            statusBadge.className = 'status-badge ' + (state.status === 'running' ? 'running' : 
                                                      state.status.includes('waiting') ? 'waiting' : '');
            
            document.getElementById('current-step').textContent = state.currentStep || 0;
            document.getElementById('total-cost').textContent = '$' + (state.totalCost || 0).toFixed(2);
            document.getElementById('mode-badge').textContent = state.mode;
            
            // Update task bar
            updateTaskBar(state);
            
            // Update optimization strategies in left panel
            updateOptimizationStrategies(state.strategyData, state.strategyModeEnabled);
            
            // Update strategy selection
            updateStrategySelection(state.waitingForStrategySelection, state.currentStrategies || []);
            
            // Update progress
            updateProgress(state);
            
            // Update messages and UI areas
            updateUIAreas(state);
            updateMessages(state);
        }
        
        
        function updateTaskBar(state) {
            const taskDesc = document.getElementById('task-bar-desc');
            const achievementCurrent = document.getElementById('achievement-current');
            
            if (state.currentTask) {
                taskDesc.textContent = state.currentTask.query;
            } else if (state.taskHistory && state.taskHistory.length > 0) {
                taskDesc.textContent = state.taskHistory[0].query;
            } else {
                taskDesc.textContent = 'GEAK-AGENT';
            }
            
            if (state.status === 'running') {
                achievementCurrent.textContent = 'Running';
                achievementCurrent.className = 'achievement-badge current';
            } else if (state.status.includes('waiting')) {
                achievementCurrent.textContent = 'Waiting';
                achievementCurrent.className = 'achievement-badge target';
            } else if (state.status === 'finished') {
                achievementCurrent.textContent = 'Finished';
                achievementCurrent.className = 'achievement-badge current';
            } else {
                achievementCurrent.textContent = 'Idle';
                achievementCurrent.className = 'achievement-badge current';
            }
        }
        
        function updateProgress(state) {
            const section = document.getElementById('progress-section');
            if (state.status === 'running' || state.status.includes('waiting')) {
                section.style.display = 'block';
                document.getElementById('progress-steps').textContent = state.currentStep || 0;
                
                // Estimate time
                if (!agentStartTime && state.status === 'running') {
                    agentStartTime = Date.now();
                }
                if (agentStartTime) {
                    const elapsed = Math.floor((Date.now() - agentStartTime) / 1000);
                    const mins = Math.floor(elapsed / 60);
                    const secs = elapsed % 60;
                    document.getElementById('progress-time').textContent = mins + 'm ' + secs + 's';
                }
                
                // Calculate progress based on strategies
                if (state.strategyData && state.strategyData.strategies) {
                    const total = state.strategyData.strategies.length;
                    const done = state.strategyData.strategies.filter(s => 
                        s.status === 'successful' || s.status === 'failed' || s.status === 'skipped' || s.status === 'partial' || s.status === 'combined'
                    ).length;
                    const exploring = state.strategyData.strategies.filter(s => s.status === 'exploring').length;
                    
                    if (total > 0) {
                        const percent = Math.round(((done + exploring * 0.5) / total) * 100);
                        document.getElementById('progress-bar-fill').style.width = percent + '%';
                        document.getElementById('progress-label').textContent = 'Strategy ' + (done + 1) + '/' + total;
                    }
                }
            } else {
                section.style.display = 'none';
                if (state.status === 'idle') {
                    agentStartTime = null;
                }
            }
        }
        
        // ===== Optimization Strategies (in left panel) =====
        function updateOptimizationStrategies(strategyData, strategyModeEnabled) {
            const optimizationList = document.getElementById('optimization-list');
            const actionsBar = document.getElementById('opt-actions-bar');
            
            if (!strategyModeEnabled) {
                optimizationList.innerHTML = '<div class="empty-strategies">Strategy mode is disabled. Enable it in settings.</div>';
                actionsBar.style.display = 'none';
                return;
            }
            
            if (!strategyData || !strategyData.exists) {
                optimizationList.innerHTML = '<div class="empty-strategies">No strategies loaded yet. Start the agent to generate strategies.</div>';
                actionsBar.style.display = 'none';
                return;
            }
            
            const strategies = strategyData.strategies;
            
            if (strategies.length === 0) {
                optimizationList.innerHTML = '<div class="empty-strategies">No strategies found</div>';
                actionsBar.style.display = 'none';
                return;
            }
            
            actionsBar.style.display = 'flex';
            
            const sortedStrategies = [...strategies].sort((a, b) => a.index - b.index);
            
            optimizationList.innerHTML = sortedStrategies.map(strategy => {
                const isPending = strategy.status === 'pending';
                const isDisabled = !isPending;
                const isHighPriority = strategy.priority >= 100;
                const priorityTag = isHighPriority ? '<span class="priority-tag">HIGH</span>' : '';
                
                return \`
                <div class="opt-item \${isDisabled ? 'disabled' : ''} \${isHighPriority ? 'high-priority' : ''}">
                    <input 
                        type="checkbox" 
                        class="opt-checkbox" 
                        id="opt-\${strategy.index}"
                        onchange="toggleOptStrategy(\${strategy.index})"
                        \${selectedOptimizationIndices.has(strategy.index) ? 'checked' : ''}
                        \${isDisabled ? 'disabled' : ''}
                    />
                    <div class="opt-content">
                        <div class="opt-header">
                            <span class="opt-name">#\${strategy.index} \${escapeHtml(strategy.name)}</span>
                            \${priorityTag}
                            <span class="status-tag \${strategy.status}">\${strategy.status}</span>
                        </div>
                        <div class="opt-desc">\${escapeHtml(strategy.description)}</div>
                        \${strategy.expected ? '<div class="opt-expected">Expected: ' + escapeHtml(strategy.expected) + '</div>' : ''}
                        \${strategy.result ? '<div class="opt-result">Result: ' + escapeHtml(strategy.result) + '</div>' : ''}
                    </div>
                </div>
                \`;
            }).join('');
        }
        
        function toggleOptStrategy(index) {
            if (selectedOptimizationIndices.has(index)) {
                selectedOptimizationIndices.delete(index);
            } else {
                selectedOptimizationIndices.add(index);
            }
            updateExploreButton();
        }
        
        function updateExploreButton() {
            const btn = document.getElementById('explore-selected-btn');
            const count = selectedOptimizationIndices.size;
            btn.textContent = '🔴 Set High Priority (' + count + ')';
            btn.disabled = count === 0;
        }
        
        function refreshStrategies() {
            // Clear the previous stale strategy data from UI
            selectedOptimizationIndices.clear();
            updateExploreButton();
            
            // Request fresh data from the backend
            vscode.postMessage({ command: 'refreshStrategies' });
        }
        
        function exploreSelected() {
            if (selectedOptimizationIndices.size === 0) return;
            
            vscode.postMessage({ 
                command: 'exploreStrategies', 
                indices: Array.from(selectedOptimizationIndices)
            });
            
            selectedOptimizationIndices.clear();
            document.querySelectorAll('.opt-checkbox').forEach(cb => cb.checked = false);
            updateExploreButton();
        }
        
        // ===== Strategy Selection (waiting) =====
        function updateStrategySelection(waiting, strategies) {
            const section = document.getElementById('strategy-select-section');
            const list = document.getElementById('strategy-select-list');
            
            if (!waiting || !strategies || strategies.length === 0) {
                section.style.display = 'none';
                return;
            }
            
            section.style.display = 'block';
            selectedStrategyId = null;
            
            list.innerHTML = strategies.map(strategy => {
                const recommendedBadge = strategy.isRecommended ? '<span style="color: #4caf50;">⭐</span>' : '';
                const recommendedClass = strategy.isRecommended ? 'recommended' : '';
                
                return \`
                    <div class="strategy-select-item \${recommendedClass}" 
                         data-strategy-id="\${strategy.id}"
                         onclick="selectStrategyItem('\${strategy.id}')">
                        <div class="s-title">
                            \${recommendedBadge}
                            \${escapeHtml(strategy.title)}
                        </div>
                        <div class="s-desc">\${escapeHtml(strategy.description)}</div>
                        \${strategy.reasoning ? '<div class="s-reason">' + escapeHtml(strategy.reasoning) + '</div>' : ''}
                    </div>
                \`;
            }).join('');
        }
        
        function selectStrategyItem(strategyId) {
            selectedStrategyId = strategyId;
            document.querySelectorAll('.strategy-select-item').forEach(item => {
                item.classList.toggle('selected', item.dataset.strategyId === strategyId);
            });
        }
        
        function confirmStrategySelect() {
            if (!selectedStrategyId) {
                const recommended = document.querySelector('.strategy-select-item.recommended');
                if (recommended) {
                    selectedStrategyId = recommended.dataset.strategyId;
                } else {
                    const first = document.querySelector('.strategy-select-item');
                    if (first) selectedStrategyId = first.dataset.strategyId;
                }
            }
            vscode.postMessage({ command: 'selectStrategy', strategyId: selectedStrategyId });
        }
        
        function skipStrategySelect() {
            vscode.postMessage({ command: 'skipStrategy' });
        }
        
        // ===== Natural Language Input (UI only) =====
        function sendNLInstruction() {
            const input = document.getElementById('nl-input');
            const text = input.value.trim();
            if (!text) return;
            // UI placeholder only - show a brief feedback
            input.value = '';
            input.placeholder = '✓ Instruction noted (feature coming soon)';
            setTimeout(() => {
                input.placeholder = 'Guide the optimization with natural language...\\n\\ne.g., "Focus on memory bandwidth" or\\n"Try vectorized operations instead"';
            }, 2000);
        }
        
        function setNLQuick(action) {
            document.getElementById('nl-input').value = action;
        }
        
        function returnToGenerate() {
            // UI placeholder only
        }
        
        // ===== UI Area Management =====
        function updateUIAreas(state) {
            const taskInputArea = document.getElementById('task-input-area');
            const messagesContainer = document.getElementById('messages-container');
            const emptyState = document.getElementById('empty-state');
            const autoModeArea = document.getElementById('auto-mode-area');
            const taskInput = document.getElementById('task-input');
            const startBtn = document.getElementById('start-task-btn');
            
            const canStartNewTask = state.status === 'idle' || 
                                   state.status === 'finished' || 
                                   state.status === 'error';
            
            // Auto Mode - show auto mode panel when idle, or messages when running
            if (currentUIMode === 'auto') {
                if (state.messages && state.messages.length > 0) {
                    autoModeArea.style.display = 'none';
                    taskInputArea.style.display = 'none';
                    messagesContainer.style.display = 'block';
                    emptyState.style.display = 'none';
                    
                    // Show results section if finished
                    if (state.status === 'finished') {
                        const resultsDiv = document.getElementById('auto-mode-results');
                        const resultsContent = document.getElementById('auto-mode-results-content');
                        if (resultsDiv && resultsContent) {
                            resultsDiv.style.display = 'block';
                            const lastMsg = state.messages[state.messages.length - 1];
                            resultsContent.textContent = lastMsg ? lastMsg.content : 'Optimization complete.';
                        }
                    }
                } else {
                    autoModeArea.style.display = 'block';
                    taskInputArea.style.display = 'none';
                    messagesContainer.style.display = 'none';
                    emptyState.style.display = 'none';
                }
                return;
            }
            
            // Vibe Coding Mode (default)
            autoModeArea.style.display = 'none';
            
            if (canStartNewTask && (!state.messages || state.messages.length === 0)) {
                taskInputArea.style.display = 'block';
                messagesContainer.style.display = 'none';
                emptyState.style.display = 'none';
                
                taskInput.value = '';
                startBtn.disabled = false;
                startBtn.textContent = '▶ Start Agent';
                
                setTimeout(() => taskInput.focus(), 100);
            } 
            else if (state.messages && state.messages.length > 0) {
                taskInputArea.style.display = 'none';
                messagesContainer.style.display = 'block';
                emptyState.style.display = 'none';
            } 
            else {
                taskInputArea.style.display = 'none';
                messagesContainer.style.display = 'none';
                emptyState.style.display = 'flex';
            }
        }
        
        function updateMessages(state) {
            const container = document.getElementById('messages-container');
            
            if (!state.messages || state.messages.length === 0) {
                container.innerHTML = '';
                return;
            }
            
            let html = '';
            let currentTaskId = null;
            
            state.messages.forEach((msg, index) => {
                if (msg.role === 'user' && state.taskHistory) {
                    const task = state.taskHistory.find(t => 
                        new Date(t.startTime).getTime() <= new Date(msg.timestamp).getTime()
                    );
                    if (task && task.id !== currentTaskId) {
                        currentTaskId = task.id;
                        html += \`
                            <div class="task-separator" data-task-id="\${task.id}">
                                <div class="task-header">
                                    <span class="task-badge">Task</span>
                                    <span class="task-title">\${escapeHtml(task.query)}</span>
                                    <span class="task-time">\${formatDateTime(task.startTime)}</span>
                                </div>
                            </div>
                        \`;
                    }
                }
                
                html += renderMessage(msg);
            });
            
            container.innerHTML = html;
            container.scrollTop = container.scrollHeight;
        }
        
        function renderMessage(msg) {
            const roleClass = msg.role === 'user' ? 'user' : 
                             msg.role === 'assistant' ? 'agent' : 'observation';
            const messageClass = msg.role === 'user' ? 'user-message' : 
                                msg.role === 'assistant' ? 'agent-message' : 'observation-message';
            const roleName = msg.role === 'assistant' ? '🤖 AGENT' :
                            msg.role === 'user' ? '👤 USER' : '📋 OBSERVATION';
            
            const COLLAPSE_THRESHOLD = 150;
            let contentHTML = '';
            
            if (msg.isAction) {
                const thought = extractThought(msg.content);
                const command = msg.actionCommand || extractCommand(msg.content);
                
                let thoughtHTML = '';
                if (thought) {
                    if (thought.length > COLLAPSE_THRESHOLD) {
                        const preview = thought.substring(0, COLLAPSE_THRESHOLD);
                        thoughtHTML = \`
                            <div class="thought-section thought-collapsed">
                                <div class="thought-label">💭 THOUGHT:</div>
                                <div class="thought-preview">\${escapeHtml(preview)}...</div>
                                <div class="thought-full" style="display: none;">\${escapeHtml(thought)}</div>
                                <button class="expand-btn" onclick="toggleThought(this)">▼ Show more</button>
                            </div>
                        \`;
                    } else {
                        thoughtHTML = \`
                            <div class="thought-section">
                                <div class="thought-label">💭 THOUGHT:</div>
                                \${escapeHtml(thought)}
                            </div>
                        \`;
                    }
                }
                
                contentHTML = \`
                    \${thoughtHTML}
                    <div class="action-section">
                        <div class="action-label">
                            <span>⚡ PROPOSED ACTION</span>
                            \${msg.actionStatus === 'pending' ? '<span class="action-status pending">● Waiting for approval</span>' : ''}
                        </div>
                        <div class="code-block">
                            <div class="code-header">
                                <span>bash</span>
                                <button class="copy-btn" onclick="copyCode('\${escapeHtml(command)}')">📋 Copy</button>
                            </div>
                            <pre><code>\${escapeHtml(command)}</code></pre>
                        </div>
                        \${renderActionControls(msg)}
                    </div>
                \`;
            } else {
                const content = msg.content;
                if (content.length > COLLAPSE_THRESHOLD) {
                    const preview = content.substring(0, COLLAPSE_THRESHOLD);
                    contentHTML = \`
                        <div class="message-preview">\${escapeHtml(preview).replace(/\\n/g, '<br>')}...</div>
                        <div class="message-full" style="display: none;">\${escapeHtml(content).replace(/\\n/g, '<br>')}</div>
                        <button class="expand-btn" onclick="toggleMessageContent(this)">▼ Show more</button>
                    \`;
                } else {
                    contentHTML = escapeHtml(content).replace(/\\n/g, '<br>');
                }
            }
            
            // Add user interaction buttons for USER messages
            const userInteractionHTML = (msg.role === 'user') ? \`
                <div class="user-interaction-btns">
                    <button class="user-interact-btn approve" onclick="onUserInteract('approve', this)">
                        <span>✓</span><span>Approve</span>
                    </button>
                    <button class="user-interact-btn reject" onclick="onUserInteract('reject', this)">
                        <span>✗</span><span>Reject</span>
                    </button>
                    <button class="user-interact-btn ask" onclick="onUserInteract('ask', this)">
                        <span>💬</span><span>Ask</span>
                    </button>
                    <button class="user-interact-btn edit" onclick="onUserInteract('edit', this)">
                        <span>✏️</span><span>Edit</span>
                    </button>
                </div>
            \` : '';
            
            return \`
                <div class="message \${messageClass}" data-action-id="\${msg.actionId || ''}">
                    <div class="message-header">
                        <span class="role-badge \${roleClass}">\${roleName}</span>
                        <span class="step-info">
                            \${msg.step ? 'Step ' + msg.step : ''}
                            \${msg.cost ? ' | $' + msg.cost.toFixed(2) : ''}
                            \${msg.timestamp ? ' | ' + formatTime(msg.timestamp) : ''}
                        </span>
                    </div>
                    <div class="message-content">\${contentHTML}</div>
                    \${userInteractionHTML}
                </div>
            \`;
        }
        
        function renderActionControls(msg) {
            if (msg.actionStatus === 'pending') {
                return \`
                    <div class="action-controls">
                        <button class="approve-btn" onclick="approveAction('\${msg.actionId}')">
                            <span>✓</span><span>Approve</span>
                        </button>
                        <button class="reject-btn" onclick="rejectAction('\${msg.actionId}')">
                            <span>✗</span><span>Reject</span>
                        </button>
                        <button class="edit-btn" onclick="editAction('\${msg.actionId}')">
                            <span>✏</span><span>Edit</span>
                        </button>
                    </div>
                \`;
            } else if (msg.actionStatus === 'approved') {
                return \`
                    <div class="action-controls">
                        <div class="action-result approved">
                            <span>✓</span>
                            <span>Approved by you</span>
                            \${msg.actionTimestamp ? '<span style="margin-left: auto; font-size: 10px;">' + formatTime(msg.actionTimestamp) + '</span>' : ''}
                        </div>
                    </div>
                \`;
            } else if (msg.actionStatus === 'rejected') {
                return \`
                    <div class="action-controls">
                        <div class="action-result rejected">
                            <span>✗</span>
                            <span>Rejected\${msg.actionReason ? ' (' + escapeHtml(msg.actionReason) + ')' : ''}</span>
                        </div>
                    </div>
                \`;
            } else if (msg.actionStatus === 'auto-approved') {
                return \`
                    <div class="action-controls">
                        <div class="action-result auto-approved">
                            <span>⚡</span>
                            <span>Auto-approved (YOLO mode)</span>
                        </div>
                    </div>
                \`;
            }
            return '';
        }
        
        // ===== User Interaction (UI only - not connected to workflow) =====
        function onUserInteract(action, btn) {
            // UI placeholder - visual feedback only, does not affect main workflow
            const container = btn.parentElement;
            container.innerHTML = '<div style="padding: 6px 10px; font-size: 11px; color: #607d8b; font-style: italic;">Action: ' + action + ' (UI preview - not connected)</div>';
        }
        
        function approveAction(actionId) {
            vscode.postMessage({ command: 'approveAction', actionId });
        }
        
        function rejectAction(actionId) {
            vscode.postMessage({ command: 'rejectAction', actionId });
        }
        
        function editAction(actionId) {
            vscode.postMessage({ command: 'editAction', actionId });
        }
        
        function setMode(mode) {
            vscode.postMessage({ command: 'setMode', mode });
        }
        
        function copyCode(code) {
            navigator.clipboard.writeText(code);
        }
        
        function scrollToTask(taskId) {
            const element = document.querySelector('[data-task-id="' + taskId + '"]');
            if (element) {
                element.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
        }
        
        function escapeHtml(text) {
            const div = document.createElement('div');
            div.textContent = text;
            return div.innerHTML;
        }
        
        function extractThought(content) {
            const match = content.match(/THOUGHT[:${'\\s'}]+([\\s\\S]*?)\`\`\`/i);
            return match ? match[1].trim() : '';
        }
        
        function extractCommand(content) {
            const match = content.match(/\`\`\`bash\\s*\\n([\\s\\S]*?)\\n\`\`\`/);
            return match ? match[1].trim() : content;
        }
        
        function formatTime(dateString) {
            const date = new Date(dateString);
            return date.toLocaleTimeString();
        }
        
        function formatDateTime(dateString) {
            const date = new Date(dateString);
            return date.toLocaleString();
        }
        
        function toggleMessageContent(button) {
            const messageContent = button.parentElement;
            const preview = messageContent.querySelector('.message-preview');
            const full = messageContent.querySelector('.message-full');
            const isExpanded = full.style.display !== 'none';
            
            if (isExpanded) {
                preview.style.display = 'block';
                full.style.display = 'none';
                button.innerHTML = '▼ Show more';
            } else {
                preview.style.display = 'none';
                full.style.display = 'block';
                button.innerHTML = '▲ Show less';
            }
        }
        
        function toggleThought(button) {
            const thoughtSection = button.parentElement;
            const preview = thoughtSection.querySelector('.thought-preview');
            const full = thoughtSection.querySelector('.thought-full');
            const isExpanded = full.style.display !== 'none';
            
            if (isExpanded) {
                preview.style.display = 'block';
                full.style.display = 'none';
                button.innerHTML = '▼ Show more';
            } else {
                preview.style.display = 'none';
                full.style.display = 'block';
                button.innerHTML = '▲ Show less';
            }
        }
    </script>
</body>
</html>`;
    }
}

