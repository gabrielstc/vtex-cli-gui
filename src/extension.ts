import * as vscode from 'vscode';

export function activate(context: vscode.ExtensionContext) {
	console.log('VTEX CLI GUI está ativa!');

	// Registra o provider da webview na sidebar
	const provider = new VtexSidebarProvider(context.extensionUri, context);
	context.subscriptions.push(
		vscode.window.registerWebviewViewProvider('vtex-cli-gui.sidebarView', provider)
	);

	// Comando para refresh do whoami
	context.subscriptions.push(
		vscode.commands.registerCommand('vtex-cli-gui.refreshWhoami', () => {
			provider.triggerRefreshWhoami();
		})
	);

	// Comando para selecionar account
	context.subscriptions.push(
		vscode.commands.registerCommand('vtex-cli-gui.selectAccount', () => {
			provider.showAccountPicker();
		})
	);

	// Comando para selecionar workspace
	context.subscriptions.push(
		vscode.commands.registerCommand('vtex-cli-gui.selectWorkspace', () => {
			provider.showWorkspacePicker();
		})
	);

	// Comando para abrir no painel
	const disposable = vscode.commands.registerCommand('vtex-cli-gui.openPanel', () => {
		// Cria o painel webview
		const panel = vscode.window.createWebviewPanel(
			'vtexCLIPanel', // Identificador interno
			'VTEX CLI', // Título que aparece na aba
			vscode.ViewColumn.One, // Coluna onde vai abrir
			{
				enableScripts: true, // Permite JavaScript no webview
				retainContextWhenHidden: true // Mantém o estado quando escondido
			}
		);

		// Define o conteúdo HTML do painel
		panel.webview.html = provider.getWebviewContent();

		// Recebe mensagens do webview
		panel.webview.onDidReceiveMessage(
			message => {
				switch (message.command) {
					case 'executeCommand':
						vscode.window.showInformationMessage(`Executando: ${message.text}`);
						// Aqui você vai executar os comandos VTEX CLI
						return;
				}
			},
			undefined,
			context.subscriptions
		);
	});

	context.subscriptions.push(disposable);
}

class VtexSidebarProvider implements vscode.WebviewViewProvider {
	private _view?: vscode.WebviewView;
	private _context: vscode.ExtensionContext;
	private _terminal?: vscode.Terminal;
	private _accountStatusBar: vscode.StatusBarItem;
	private _workspaceStatusBar: vscode.StatusBarItem;
	private _refreshStatusBar: vscode.StatusBarItem;

	constructor(private readonly _extensionUri: vscode.Uri, context: vscode.ExtensionContext) {
		this._context = context;

		// Cria os status bar items
		this._accountStatusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
		this._accountStatusBar.command = 'vtex-cli-gui.selectAccount';
		this._accountStatusBar.tooltip = 'VTEX Account - Clique para trocar';
		this._accountStatusBar.show();
		context.subscriptions.push(this._accountStatusBar);

		this._workspaceStatusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 99);
		this._workspaceStatusBar.command = 'vtex-cli-gui.selectWorkspace';
		this._workspaceStatusBar.tooltip = 'VTEX Workspace - Clique para trocar';
		this._workspaceStatusBar.show();
		context.subscriptions.push(this._workspaceStatusBar);

		// Cria o botão de refresh
		this._refreshStatusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 98);
		this._refreshStatusBar.text = '$(sync)';
		this._refreshStatusBar.tooltip = 'Refresh VTEX Info (vtex whoami)';
		this._refreshStatusBar.command = 'vtex-cli-gui.refreshWhoami';
		this._refreshStatusBar.show();
		context.subscriptions.push(this._refreshStatusBar);

		// Atualiza os status bars inicialmente
		this.updateStatusBars();

		// Monitora quando o terminal é fechado
		vscode.window.onDidCloseTerminal(terminal => {
			if (terminal === this._terminal) {
				this._terminal = undefined;
			}
		});
	}

	public resolveWebviewView(
		webviewView: vscode.WebviewView,
		context: vscode.WebviewViewResolveContext,
		_token: vscode.CancellationToken
	) {
		this._view = webviewView;

		webviewView.webview.options = {
			enableScripts: true,
			localResourceRoots: [this._extensionUri]
		};

		webviewView.webview.html = this.getWebviewContent();

		// Envia os accounts e workspaces salvos quando a view é carregada
		this.updateAccounts();
		this.updateWorkspaces();

		// Recebe mensagens do webview
		webviewView.webview.onDidReceiveMessage(async data => {
			console.log('Mensagem recebida:', data.command);
			try {
				switch (data.command) {
					case 'addAccount':
						console.log('Executando addAccount');
						await this.addAccount();
						break;
					case 'loginAccount':
						await this.loginAccount(data.account);
						break;
					case 'removeAccount':
						await this.removeAccount(data.account);
						break;
					case 'executeCommand':
						await this.executeVtexCommand(data.text);
						break;
					case 'getAccounts':
						this.updateAccounts();
						break;
					case 'addWorkspace':
						console.log('Executando addWorkspace');
						await this.addWorkspace();
						break;
					case 'useWorkspace':
						await this.useWorkspace(data.workspace);
						break;
					case 'removeWorkspace':
						await this.removeWorkspace(data.workspace);
						break;
					case 'getWorkspaces':
						this.updateWorkspaces();
						break;
					case 'refreshWhoami':
						console.log('[CASE] refreshWhoami case executado');
						await this.refreshWhoami();
						console.log('[CASE] refreshWhoami finalizado');
						break;
				}
			} catch (error) {
				console.error('Erro ao processar comando:', error);
				vscode.window.showErrorMessage('Erro: ' + error);
			}
		});
	}

	private async addAccount() {
		const account = await vscode.window.showInputBox({
			prompt: 'Digite o nome da account VTEX',
			placeHolder: 'exemplo: minhaaccount'
		});

		if (account) {
			const accounts = this.getAccounts();
			if (!accounts.includes(account)) {
				accounts.push(account);
				await this._context.workspaceState.update('vtexAccounts', accounts);
				this.updateAccounts();
				vscode.window.showInformationMessage(`Account "${account}" adicionada!`);
			} else {
				vscode.window.showWarningMessage(`Account "${account}" já existe!`);
			}
		}
	}

	private async removeAccount(account: string) {
		const accounts = this.getAccounts().filter(a => a !== account);
		await this._context.workspaceState.update('vtexAccounts', accounts);
		this.updateAccounts();
		vscode.window.showInformationMessage(`Account "${account}" removida!`);
	}

	private async loginAccount(account: string) {
		// Verifica se já fez login nas últimas 23 horas
		const lastLoginTime = this.getLastLoginTime(account);
		const now = Date.now();
		const hoursSinceLogin = lastLoginTime ? (now - lastLoginTime) / (1000 * 60 * 60) : 24;
		
		let command: string;
		if (hoursSinceLogin < 23) {
			// Usa switch se o login ainda é válido
			command = `vtex switch ${account}`;
			await this.executeVtexCommand(command, false);
		} else {
			// Usa login se passou mais de 23 horas
			command = `vtex login ${account}`;
			await this.executeVtexCommand(command, true);
		}
		
		await this._context.workspaceState.update('currentAccount', account);
		this.updateAccounts();
	}

	private getAccounts(): string[] {
		return this._context.workspaceState.get('vtexAccounts', []);
	}

	private getCurrentAccount(): string | undefined {
		return this._context.workspaceState.get('currentAccount');
	}

	private getLastLoginTime(account: string): number | undefined {
		const loginTimes = this._context.workspaceState.get<{[key: string]: number}>('loginTimes', {});
		return loginTimes[account];
	}

	private async saveLoginTime(account: string) {
		const loginTimes = this._context.workspaceState.get<{[key: string]: number}>('loginTimes', {});
		loginTimes[account] = Date.now();
		await this._context.workspaceState.update('loginTimes', loginTimes);
	}

	private updateAccounts() {
		if (this._view) {
			this._view.webview.postMessage({
				command: 'updateAccounts',
				accounts: this.getAccounts(),
				currentAccount: this.getCurrentAccount()
			});
		}
		this.updateStatusBars();
	}

	private async addWorkspace() {
		const workspace = await vscode.window.showInputBox({
			prompt: 'Digite o nome do workspace',
			placeHolder: 'exemplo: development'
		});

		if (workspace) {
			const workspaces = this.getWorkspaces();
			if (!workspaces.includes(workspace)) {
				workspaces.push(workspace);
				await this._context.workspaceState.update('vtexWorkspaces', workspaces);
				this.updateWorkspaces();
				vscode.window.showInformationMessage(`Workspace "${workspace}" adicionado!`);
			} else {
				vscode.window.showWarningMessage(`Workspace "${workspace}" já existe!`);
			}
		}
	}

	private async removeWorkspace(workspace: string) {
		const workspaces = this.getWorkspaces().filter(w => w !== workspace);
		await this._context.workspaceState.update('vtexWorkspaces', workspaces);
		this.updateWorkspaces();
		vscode.window.showInformationMessage(`Workspace "${workspace}" removido!`);
	}

	private async useWorkspace(workspace: string) {
		await this.executeVtexCommand(`vtex use ${workspace}`);
		await this._context.workspaceState.update('currentWorkspace', workspace);
		this.updateWorkspaces();
	}

	private getWorkspaces(): string[] {
		return this._context.workspaceState.get('vtexWorkspaces', []);
	}

	private getCurrentWorkspace(): string | undefined {
		return this._context.workspaceState.get('currentWorkspace');
	}

	private updateWorkspaces() {
		console.log('[updateWorkspaces] Chamado');
		console.log('[updateWorkspaces] _view exists:', !!this._view);
		console.log('[updateWorkspaces] workspaces:', this.getWorkspaces());
		console.log('[updateWorkspaces] currentWorkspace:', this.getCurrentWorkspace());
		
		if (this._view) {
			this._view.webview.postMessage({
				command: 'updateWorkspaces',
				workspaces: this.getWorkspaces(),
				currentWorkspace: this.getCurrentWorkspace()
			});
		}
		this.updateStatusBars();
	}

	private updateStatusBars() {
		const account = this.getCurrentAccount();
		const workspace = this.getCurrentWorkspace();

		if (account) {
			this._accountStatusBar.text = `$(account) ${account}`;
		} else {
			this._accountStatusBar.text = '$(account) No Account';
		}

		if (workspace) {
			this._workspaceStatusBar.text = `$(layers) ${workspace}`;
		} else {
			this._workspaceStatusBar.text = '$(layers) No Workspace';
		}
	}

	public triggerRefreshWhoami() {
		this.refreshWhoami();
	}

	public async showAccountPicker() {
		const accounts = this.getAccounts();
		const currentAccount = this.getCurrentAccount();

		if (accounts.length === 0) {
			const action = await vscode.window.showInformationMessage(
				'Nenhuma account cadastrada.',
				'Adicionar Account',
				'Refresh'
			);
			if (action === 'Adicionar Account') {
				await this.addAccount();
			} else if (action === 'Refresh') {
				await this.refreshWhoami();
			}
			return;
		}

		const items = accounts.map(account => ({
			label: account === currentAccount ? `$(check) ${account}` : account,
			description: account === currentAccount ? 'Ativa' : '',
			account: account
		}));

		items.push(
			{ label: '$(add) Adicionar nova account', description: '', account: '__ADD__' },
			{ label: '$(sync) Refresh (vtex whoami)', description: '', account: '__REFRESH__' }
		);

		const selected = await vscode.window.showQuickPick(items, {
			placeHolder: 'Selecione uma account VTEX',
			matchOnDescription: true
		});

		if (selected) {
			if (selected.account === '__ADD__') {
				await this.addAccount();
			} else if (selected.account === '__REFRESH__') {
				await this.refreshWhoami();
			} else if (selected.account !== currentAccount) {
				await this.loginAccount(selected.account);
			}
		}
	}

	public async showWorkspacePicker() {
		const workspaces = this.getWorkspaces();
		const currentWorkspace = this.getCurrentWorkspace();

		if (workspaces.length === 0) {
			const action = await vscode.window.showInformationMessage(
				'Nenhum workspace cadastrado.',
				'Adicionar Workspace',
				'Refresh'
			);
			if (action === 'Adicionar Workspace') {
				await this.addWorkspace();
			} else if (action === 'Refresh') {
				await this.refreshWhoami();
			}
			return;
		}

		const items = workspaces.map(workspace => ({
			label: workspace === currentWorkspace ? `$(check) ${workspace}` : workspace,
			description: workspace === currentWorkspace ? 'Ativo' : '',
			workspace: workspace
		}));

		items.push(
			{ label: '$(add) Adicionar novo workspace', description: '', workspace: '__ADD__' },
			{ label: '$(sync) Refresh (vtex whoami)', description: '', workspace: '__REFRESH__' }
		);

		const selected = await vscode.window.showQuickPick(items, {
			placeHolder: 'Selecione um workspace VTEX',
			matchOnDescription: true
		});

		if (selected) {
			if (selected.workspace === '__ADD__') {
				await this.addWorkspace();
			} else if (selected.workspace === '__REFRESH__') {
				await this.refreshWhoami();
			} else if (selected.workspace !== currentWorkspace) {
				await this.useWorkspace(selected.workspace);
			}
		}
	}

	private async refreshWhoami() {
		console.log('[refreshWhoami] Iniciando...');
		
		if (this._view) {
			this._view.webview.postMessage({
				command: 'terminalOutput',
				text: 'PS > vtex whoami',
				type: 'command'
			});
		}

		const { exec } = require('child_process');
		const { promisify } = require('util');
		const execPromise = promisify(exec);
		
		try {
			console.log('[refreshWhoami] Executando comando...');
			const { stdout, stderr } = await execPromise('vtex whoami', { 
				cwd: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath 
			});
			
			const output = stdout + stderr;
			console.log('[refreshWhoami] Output recebido:', output.substring(0, 100));
			
			if (this._view) {
				this._view.webview.postMessage({
					command: 'terminalOutput',
					text: output.trim(),
					type: 'info'
				});
			}
			
			// Parseia o output
			const cleanOutput = output.replace(/\s+/g, ' ').trim();
			const match = cleanOutput.match(/Logged into (\S+) as (\S+) at (\S+)\s+workspace (\S+)/);
			console.log('[refreshWhoami] Match result:', match);
			
			if (match) {
				const [, account, user, , workspace] = match;
				console.log('[refreshWhoami] Parsed - Account:', account, 'Workspace:', workspace);
				
				// Adiciona account se não existir (mesma lógica do addAccount)
				const accounts = this.getAccounts();
				console.log('[refreshWhoami] Accounts antes:', accounts);
				if (!accounts.includes(account)) {
					accounts.push(account);
					await this._context.workspaceState.update('vtexAccounts', accounts);
					console.log('[refreshWhoami] Account adicionada:', account);
					vscode.window.showInformationMessage(`Account "${account}" foi adicionada automaticamente!`);
				}
				
				// Adiciona workspace se não existir (mesma lógica do addWorkspace)
				const workspaces = this.getWorkspaces();
				console.log('[refreshWhoami] Workspaces antes:', workspaces);
				if (!workspaces.includes(workspace)) {
					workspaces.push(workspace);
					console.log('[refreshWhoami] Workspace adicionado ao array:', workspaces);
					await this._context.workspaceState.update('vtexWorkspaces', workspaces);
					console.log('[refreshWhoami] Workspace salvo no state');
					vscode.window.showInformationMessage(`Workspace "${workspace}" foi adicionado automaticamente!`);
				}
				
				// Atualiza a account atual
				await this._context.workspaceState.update('currentAccount', account);
				
				// Atualiza o workspace atual
				await this._context.workspaceState.update('currentWorkspace', workspace);
				
				// Pequeno delay para garantir que o state foi salvo
				await new Promise(resolve => setTimeout(resolve, 100));
				
				console.log('[refreshWhoami] Chamando updateAccounts e updateWorkspaces...');
				// Atualiza a UI
				this.updateAccounts();
				this.updateWorkspaces();
				console.log('[refreshWhoami] updateAccounts e updateWorkspaces chamados');
				
				vscode.window.showInformationMessage(`✓ Account: ${account} | Workspace: ${workspace}`);
			} else {
				vscode.window.showWarningMessage('Não foi possível extrair as informações do whoami');
			}
		} catch (error: any) {
			console.error('[refreshWhoami] Erro:', error);
			vscode.window.showErrorMessage('Erro ao executar vtex whoami. Verifique se está logado.');
			if (this._view) {
				this._view.webview.postMessage({
					command: 'terminalOutput',
					text: 'Erro: ' + error.message,
					type: 'error'
				});
			}
		}
	}

	private async executeVtexCommand(command: string, isLogin: boolean = false) {
		// Para comando de login, usa lógica específica
		if (isLogin) {
			await this.executeLoginCommand(command);
			return;
		}

		// Para vtex link, usa terminal tradicional (comando interativo)
		if (command.includes('vtex link')) {
			if (!this._terminal) {
				this._terminal = vscode.window.createTerminal('VTEX CLI');
			}
			this._terminal.show();
			this._terminal.sendText(command);
			
			if (this._view) {
				this._view.webview.postMessage({
					command: 'terminalOutput',
					text: 'PS > ' + command,
					type: 'command'
				});
				this._view.webview.postMessage({
					command: 'terminalOutput',
					text: 'Comando executando no terminal do VS Code...',
					type: 'info'
				});
			}
			return;
		}

		// Mostra o comando no terminal integrado
		if (this._view) {
			this._view.webview.postMessage({
				command: 'terminalOutput',
				text: 'PS > ' + command,
				type: 'command'
			});
		}

		// Usa spawn para capturar output em tempo real
		const { spawn } = require('child_process');
		const child = spawn('powershell.exe', ['-Command', command], {
			cwd: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath
		});

		let hasOutput = false;

		// Captura stdout em tempo real
		child.stdout?.on('data', (data: Buffer) => {
			hasOutput = true;
			const text = data.toString();
			if (this._view) {
				this._view.webview.postMessage({
					command: 'terminalOutput',
					text: text.trim(),
					type: 'info'
				});
			}
		});

		// Captura stderr em tempo real
		child.stderr?.on('data', (data: Buffer) => {
			hasOutput = true;
			const text = data.toString();
			if (this._view) {
				this._view.webview.postMessage({
					command: 'terminalOutput',
					text: text.trim(),
					type: 'error'
				});
			}
		});

		// Quando termina
		child.on('close', (code: number) => {
			if (!hasOutput && this._view) {
				this._view.webview.postMessage({
					command: 'terminalOutput',
					text: '(comando executado sem output)',
					type: 'info'
				});
			}
			
			// Adiciona linha em branco para separar comandos
			if (this._view) {
				this._view.webview.postMessage({
					command: 'terminalOutput',
					text: '',
					type: 'info'
				});
			}
		});

		// Tratamento de erro
		child.on('error', (err: Error) => {
			if (this._view) {
				this._view.webview.postMessage({
					command: 'terminalOutput',
					text: 'Erro: ' + err.message,
					type: 'error'
				});
			}
		});

		// Também mostra no terminal do VS Code para comandos interativos
		if (!this._terminal) {
			this._terminal = vscode.window.createTerminal('VTEX CLI');
		}
		this._terminal.sendText(command);
	}

	private async executeLoginCommand(command: string) {
		if (this._view) {
			this._view.webview.postMessage({
				command: 'commandExecuting',
				text: command
			});
		}

		// Usa child_process para executar e capturar output
		const { exec } = require('child_process');
		
		exec(command, { cwd: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath }, (error: any, stdout: string, stderr: string) => {
			const output = stdout + stderr;
			
			// Verifica se o login foi bem-sucedido
			if (output.includes('Logged into')) {
				// Extrai as informações do login
				const match = output.match(/Logged into (\S+) as (\S+) at workspace (\S+)/);
				if (match && this._view) {
					const [, account, user, workspace] = match;
					
					// Salva o timestamp do login bem-sucedido
					this.saveLoginTime(account);
					
					this._view.webview.postMessage({
						command: 'loginSuccess',
						account: account,
						user: user,
						workspace: workspace
					});
					vscode.window.showInformationMessage(`✓ Login realizado: ${user} @ ${account} (${workspace})`);
				}
			} else if (error || output.includes('error') || output.includes('Error')) {
				if (this._view) {
					this._view.webview.postMessage({
						command: 'loginError',
						message: output
					});
				}
				vscode.window.showErrorMessage('Erro ao fazer login. Verifique o terminal.');
			}
			
			// Mostra o output no terminal também
			if (!this._terminal) {
				this._terminal = vscode.window.createTerminal('VTEX CLI');
			}
			this._terminal.show();
			this._terminal.sendText(command);
		});
	}

	public getWebviewContent(): string {
		return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
	<meta charset="UTF-8">
	<meta name="viewport" content="width=device-width, initial-scale=1.0">
	<title>VTEX CLI</title>
	<style>
		body {
			padding: 10px;
			color: var(--vscode-foreground);
			font-family: var(--vscode-font-family);
			font-size: 13px;
		}
		h2 {
			font-size: 14px;
			margin: 10px 0 8px 0;
			color: var(--vscode-foreground);
		}
		.section-header {
			display: flex;
			justify-content: space-between;
			align-items: center;
			margin-bottom: 8px;
		}
		.section-header h2 {
			margin: 0;
		}
		.btn-refresh {
			background: var(--vscode-button-secondaryBackground);
			color: var(--vscode-button-secondaryForeground);
			padding: 4px 10px;
			font-size: 11px;
			margin: 0;
			border-radius: 3px;
		}
		.btn-refresh:hover {
			background: var(--vscode-button-secondaryHoverBackground);
		}
		button {
			background: var(--vscode-button-background);
			color: var(--vscode-button-foreground);
			border: none;
			padding: 6px 12px;
			cursor: pointer;
			margin: 3px 3px 3px 0;
			font-size: 12px;
			border-radius: 2px;
		}
		button:hover {
			background: var(--vscode-button-hoverBackground);
		}
		.section {
			margin: 15px 0;
			padding-bottom: 10px;
			border-bottom: 1px solid var(--vscode-panel-border);
		}
		.account-item {
			display: flex;
			align-items: center;
			justify-content: space-between;
			padding: 6px 8px;
			margin: 4px 0;
			background: var(--vscode-list-hoverBackground);
			border-radius: 3px;
		}
		.account-item.active {
			background: var(--vscode-list-activeSelectionBackground);
			color: var(--vscode-list-activeSelectionForeground);
		}
		.account-name {
			flex: 1;
			font-weight: 500;
		}
		.account-badge {
			background: var(--vscode-badge-background);
			color: var(--vscode-badge-foreground);
			padding: 2px 6px;
			border-radius: 10px;
			font-size: 10px;
			margin-right: 8px;
		}
		.btn-small {
			padding: 4px 8px;
			font-size: 11px;
		}
		.btn-add {
			background: var(--vscode-button-secondaryBackground);
			color: var(--vscode-button-secondaryForeground);
			width: 100%;
			margin-top: 5px;
		}
		.btn-add:hover {
			background: var(--vscode-button-secondaryHoverBackground);
		}
		.empty-state {
			color: var(--vscode-descriptionForeground);
			padding: 10px;
			text-align: center;
			font-size: 12px;
		}
		.terminal {
			background: var(--vscode-terminal-background);
			color: var(--vscode-terminal-foreground);
			font-family: 'Consolas', 'Courier New', monospace;
			font-size: 12px;
			padding: 10px;
			margin-top: 10px;
			border-radius: 4px;
			min-height: 100px;
			max-height: 300px;
			overflow-y: auto;
			border: 1px solid var(--vscode-panel-border);
		}
		.terminal::-webkit-scrollbar {
			width: 10px;
		}
		.terminal::-webkit-scrollbar-track {
			background: var(--vscode-scrollbarSlider-background);
			border-radius: 4px;
		}
		.terminal::-webkit-scrollbar-thumb {
			background: var(--vscode-scrollbarSlider-hoverBackground);
			border-radius: 4px;
		}
		.terminal::-webkit-scrollbar-thumb:hover {
			background: var(--vscode-scrollbarSlider-activeBackground);
		}
		.terminal-line {
			margin: 2px 0;
			line-height: 1.4;
			white-space: pre-wrap;
			word-wrap: break-word;
		}
		.terminal-command {
			color: var(--vscode-terminal-ansiBlue);
			font-weight: bold;
		}
		.terminal-error {
			color: var(--vscode-terminal-ansiRed);
		}
		.terminal-success {
			color: var(--vscode-terminal-ansiGreen);
		}
		.terminal-info {
			color: var(--vscode-terminal-ansiBrightBlack);
		}
		.terminal-header {
			display: flex;
			justify-content: space-between;
			align-items: center;
			margin-bottom: 5px;
		}
		.terminal-clear {
			background: transparent;
			color: var(--vscode-descriptionForeground);
			padding: 2px 8px;
			font-size: 11px;
			margin: 0;
		}
	</style>
</head>
<body>
	<div class="section">
		<div class="section-header">
			<h2>📋 Accounts</h2>
			<button class="btn-refresh" onclick="window.refreshWhoami()" title="Atualizar informações do VTEX CLI">🔄 Refresh</button>
		</div>
		<div id="accountsList"></div>
		<button class="btn-add" onclick="window.addAccount()">+ Adicionar Account</button>
	</div>

	<div class="section">
		<h2>🔧 Workspaces</h2>
		<div id="workspacesList"></div>
		<button class="btn-add" onclick="window.addWorkspace()">+ Adicionar Workspace</button>
	</div>

	<div class="section">
		<h2>⚡ Comandos Rápidos</h2>
		<button onclick="window.executeCommand('vtex whoami')">Whoami</button>
		<button onclick="window.executeCommand('vtex list')">List Apps</button>
		<button onclick="window.executeCommand('vtex link')">Link</button>
		<button onclick="window.executeCommand('vtex workspace list')">WS List</button>
		<button onclick="window.executeCommand('vtex workspace reset')">WS Reset</button>
	</div>

	<div class="section">
		<div class="terminal-header">
			<h2>💻 Terminal</h2>
			<button class="terminal-clear" onclick="window.clearTerminal()">✕ Limpar</button>
		</div>
		<div id="terminal" class="terminal"></div>
	</div>

	<script>
		(function() {
			const vscode = acquireVsCodeApi();
			let accounts = [];
			let currentAccount = null;
			let workspaces = [];
			let currentWorkspace = null;

			// Recebe mensagens do extension
			window.addEventListener('message', event => {
				const message = event.data;
				switch (message.command) {
					case 'updateAccounts':
						accounts = message.accounts;
						currentAccount = message.currentAccount;
						renderAccounts();
						break;
					case 'updateWorkspaces':
						workspaces = message.workspaces;
						currentWorkspace = message.currentWorkspace;
						renderWorkspaces();
						break;
					case 'commandExecuting':
						showStatus('Executando: ' + message.text, 'info');
						break;
					case 'commandExecuted':
						showStatus('Comando enviado ✓', 'success');
						break;
					case 'commandSuccess':
						showStatus('✓ ' + message.message, 'success');
						addTerminalLine(message.message, 'success');
						break;
					case 'commandError':
						showStatus('✗ ' + message.message, 'error');
						addTerminalLine(message.message, 'error');
						break;
					case 'terminalOutput':
						addTerminalLine(message.text, message.type || 'info');
						break;					case 'loginSuccess':
						showStatus('✓ Login realizado: ' + message.user + ' @ ' + message.account + ' (' + message.workspace + ')', 'success');
						break;
					case 'loginError':
						showStatus('✗ Erro ao fazer login', 'error');
						break;
				}
			});

			function showStatus(text, type) {
			// Remove status anterior se existir
			const oldStatus = document.getElementById('status');
			if (oldStatus) {
				oldStatus.remove();
			}

			// Cria novo status
			const status = document.createElement('div');
			status.id = 'status';
			status.textContent = text;
			const bgColor = type === 'success' ? 'var(--vscode-testing-iconPassed)' : 
			                 type === 'error' ? 'var(--vscode-testing-iconFailed)' : 
			                 'var(--vscode-statusBar-background)';
			status.style.cssText = 'position: fixed; bottom: 10px; left: 10px; right: 10px; padding: 8px; border-radius: 3px; font-size: 11px; text-align: center; background: ' + bgColor + '; color: var(--vscode-statusBar-foreground);';
			document.body.appendChild(status);

			// Remove após 5 segundos (mais tempo para mensagens de sucesso/erro)
			const timeout = type === 'info' ? 3000 : 5000;
			setTimeout(() => status.remove(), timeout);
		}

		function renderAccounts() {
			const list = document.getElementById('accountsList');
			if (accounts.length === 0) {
				list.innerHTML = '<div class="empty-state">Nenhuma account salva</div>';
				return;
			}

			list.innerHTML = accounts.map(account => {
				const isActive = account === currentAccount;
			const loginBtn = !isActive ? '<button class="btn-small" onclick="window.loginAccount(\\''+account+'\\')">Login</button>' : '';
			return '<div class="account-item ' + (isActive ? 'active' : '') + '">' +
				'<div class="account-name">' +
					(isActive ? '<span class="account-badge">ATIVA</span>' : '') +
					account +
				'</div>' +
				'<div>' +
					loginBtn +
					'<button class="btn-small" onclick="window.removeAccount(\\''+account+'\\')">✕</button>' +
					'</div>' +
				'</div>';
			}).join('');
		}

		// Funções globais
		window.addAccount = function() {
			console.log('addAccount chamado');
			vscode.postMessage({ command: 'addAccount' });
		};

		window.loginAccount = function(account) {
			console.log('loginAccount chamado:', account);
			vscode.postMessage({ command: 'loginAccount', account });
		};

		window.removeAccount = function(account) {
			console.log('removeAccount chamado:', account);
			vscode.postMessage({ command: 'removeAccount', account });
		};

		window.executeCommand = function(command) {
			console.log('executeCommand chamado:', command);
			vscode.postMessage({ command: 'executeCommand', text: command });
		};

		function renderWorkspaces() {
			const list = document.getElementById('workspacesList');
			if (workspaces.length === 0) {
				list.innerHTML = '<div class="empty-state">Nenhum workspace salvo</div>';
				return;
			}

			list.innerHTML = workspaces.map(workspace => {
				const isActive = workspace === currentWorkspace;
			const useText = isActive ? 'Atualizar' : 'Use';
			return '<div class="account-item ' + (isActive ? 'active' : '') + '">' +
				'<div class="account-name">' +
					(isActive ? '<span class="account-badge">ATIVO</span>' : '') +
					workspace +
				'</div>' +
				'<div>' +
					'<button class="btn-small" onclick="window.useWorkspace(\\''+workspace+'\\')">'+useText+'</button>' +
					'<button class="btn-small" onclick="window.removeWorkspace(\\''+workspace+'\\')">✕</button>' +
				'</div>' +
			'</div>';
		}).join('');
	}

	window.addWorkspace = function() {
		console.log('addWorkspace chamado');
		vscode.postMessage({ command: 'addWorkspace' });
	};

	window.useWorkspace = function(workspace) {
		console.log('useWorkspace chamado:', workspace);
		vscode.postMessage({ command: 'useWorkspace', workspace });
	};

	window.removeWorkspace = function(workspace) {
		console.log('removeWorkspace chamado:', workspace);
		vscode.postMessage({ command: 'removeWorkspace', workspace });
	};

	function addTerminalLine(text, type) {
		const terminal = document.getElementById('terminal');
		if (!terminal) return;
		
		const line = document.createElement('div');
		line.className = 'terminal-line terminal-' + type;
		line.textContent = text;
		terminal.appendChild(line);
		
		// Auto-scroll para o final
		terminal.scrollTop = terminal.scrollHeight;
	}

	window.clearTerminal = function() {
		const terminal = document.getElementById('terminal');
		if (terminal) {
			terminal.innerHTML = '';
		}
	};

	window.refreshWhoami = function() {
		console.log('refreshWhoami chamado');
		vscode.postMessage({ command: 'refreshWhoami' });
	};

	// Solicita a lista de accounts e workspaces ao carregar
	vscode.postMessage({ command: 'getAccounts' });
	vscode.postMessage({ command: 'getWorkspaces' });
})();
</script>
</body>
</html>`;
	}
}

export function deactivate() {}