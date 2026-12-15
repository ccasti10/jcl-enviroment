import * as vscode from 'vscode';
import * as fs from 'fs/promises';
import * as path from 'path';
import { JclEnvironmentsConfig } from './core/config.types';
import { ReplacementEngine } from './core/replacementEngine';
import { EnvironmentDetector } from './core/environmentDetector';
import { analyzeJcl, applyAnalysisChoices, findOfferedLibraryBlocks } from './core/jclAnalyzer';
import { openAnalysisWebView } from './webview/analysisWebView';
import {
    addIgnoredPrefix,
    applyPrefixMapping,
    extractPrefix,
    findPrefixConflicts,
    findPrefixOwner,
    PrefixConflict,
    suggestPrefix
} from './core/prefixConfig';
import {
    loadJclEnvironmentsConfig,
    resolveConfigFilePath,
    saveJclEnvironmentsConfig
} from './core/configLoader';

/**
 * Prefijos sin configurar: los subraya en el JCL, los lista en el panel
 * Problemas y permite agregarlos (o ignorarlos) desde el propio código, con la
 * bombilla o con clic derecho. Así el aviso no se pierde al cerrarse la
 * notificación.
 */

const DIAGNOSTIC_SOURCE = 'JCL Switcher';
const DIAGNOSTIC_CODE = 'prefijo-desconocido';
const LIBRARY_DIAGNOSTIC_CODE = 'libreria-sin-plantilla';
const CURSOR_CONTEXT_KEY = 'jclSwitcher.cursorOnUnknownPrefix';

/** Si la configuración no define ambientes, los mismos que propone el panel. */
const DEFAULT_ENVIRONMENTS = ['DESARROLLO', 'TEST', 'PRODUCCION'];

export interface UnknownPrefixDeps {
    getConfig(): JclEnvironmentsConfig | undefined;
    /** Ambiente actual del documento (marcado a mano o detectado). */
    getCurrentEnvironment(document: vscode.TextDocument): string | undefined;
    refreshConfig(): Promise<void>;
    isJclFile(document: vscode.TextDocument): boolean;
    log(message: string): void;
}

interface PrefixCommandArgs {
    prefix?: string;
    uri?: string;
}

/**
 * Lee la configuración del disco justo antes de modificarla, para no pisar
 * cambios hechos a mano. Si el archivo existe pero no se puede leer, no
 * sigue: escribir encima borraría todas las reglas.
 */
async function loadConfigForEdit(): Promise<JclEnvironmentsConfig | undefined> {
    const fresh = await loadJclEnvironmentsConfig();

    if (fresh) {
        return fresh;
    }

    const filePath = await resolveConfigFilePath();

    if (filePath) {
        try {
            await fs.access(filePath);

            vscode.window.showErrorMessage(
                'JCL Switcher: jcl-environments.json tiene un error y no se puede leer. Corrígelo antes de agregar reglas, para no perder las que tiene.'
            );
            return undefined;
        } catch {
            // No existe: se crea uno nuevo.
        }
    }

    return {};
}

/** true sobrescribe, false deja la tarjeta anterior, undefined cancela. */
async function askOverwrite(conflict: PrefixConflict, newName: string): Promise<boolean | undefined> {
    const where = conflict.environments.length > 0 ? ` (${conflict.environments.join(', ')})` : '';
    const choice = await vscode.window.showWarningMessage(
        `El prefijo ${conflict.value} ya existe en la tarjeta "${conflict.ownerName}"${where}. ¿Sobrescribir?`,
        {
            modal: true,
            detail: `Sobrescribir lo deja en ${newName} y lo quita de "${conflict.ownerName}". No sobrescribir lo deja en "${conflict.ownerName}".`
        },
        'Sobrescribir',
        'No sobrescribir'
    );

    return choice === undefined ? undefined : choice === 'Sobrescribir';
}

export class UnknownPrefixFeature implements vscode.CodeActionProvider {
    public static readonly providedCodeActionKinds = [vscode.CodeActionKind.QuickFix];

    private readonly diagnostics = vscode.languages.createDiagnosticCollection('jclSwitcher');
    private readonly timers = new Map<string, NodeJS.Timeout>();

    /**
     * Documentos con el análisis encendido. Al abrir un JCL no se marca nada:
     * las marcas aparecen solo con "Analizar JCL" y se van al cerrar su panel.
     */
    private readonly analyzed = new Set<string>();

    constructor(private readonly deps: UnknownPrefixDeps) {}

    public register(context: vscode.ExtensionContext): void {
        context.subscriptions.push(
            this.diagnostics,
            vscode.commands.registerCommand('jclSwitcher.addPrefix', (args?: PrefixCommandArgs) => this.addPrefix(args)),
            vscode.commands.registerCommand('jclSwitcher.ignorePrefix', (args?: PrefixCommandArgs) => this.ignorePrefix(args)),
            vscode.commands.registerCommand('jclSwitcher.analyze', () => this.analyze(context.extensionUri)),
            vscode.languages.registerCodeActionsProvider(
                [{ language: 'jcl' }, { pattern: '**/*.{jcl,JCL,jclinc,proc,prc}' }],
                this,
                { providedCodeActionKinds: UnknownPrefixFeature.providedCodeActionKinds }
            ),
            vscode.workspace.onDidOpenTextDocument(document => this.update(document)),
            vscode.workspace.onDidChangeTextDocument(event => this.scheduleUpdate(event.document)),
            vscode.workspace.onDidCloseTextDocument(document => {
                this.analyzed.delete(document.uri.toString());
                this.diagnostics.delete(document.uri);
                this.cancelTimer(document);
            }),
            vscode.window.onDidChangeActiveTextEditor(() => this.updateCursorContext()),
            vscode.window.onDidChangeTextEditorSelection(() => this.updateCursorContext()),
            { dispose: () => this.timers.forEach(timer => clearTimeout(timer)) }
        );

        this.updateAll();
    }

    /** Vuelve a revisar todos los JCL abiertos (por ejemplo, al cambiar la config). */
    public updateAll(): void {
        vscode.workspace.textDocuments.forEach(document => this.update(document));
        this.updateCursorContext();
    }

    // =====================================================================
    // SUBRAYADO Y PANEL PROBLEMAS
    // =====================================================================

    private scheduleUpdate(document: vscode.TextDocument): void {
        if (!this.deps.isJclFile(document)) {
            return;
        }

        this.cancelTimer(document);
        this.timers.set(
            document.uri.toString(),
            setTimeout(() => {
                this.timers.delete(document.uri.toString());
                this.update(document);
                this.updateCursorContext();
            }, 400)
        );
    }

    private cancelTimer(document: vscode.TextDocument): void {
        const key = document.uri.toString();
        const timer = this.timers.get(key);

        if (timer) {
            clearTimeout(timer);
            this.timers.delete(key);
        }
    }

    private update(document: vscode.TextDocument): void {
        const config = this.deps.getConfig();

        if (!config || !this.deps.isJclFile(document) || !this.analyzed.has(document.uri.toString())) {
            this.diagnostics.delete(document.uri);
            return;
        }

        try {
            const text = document.getText();

            // Dentro de un JOBLIB/STEPLIB sin plantilla no se marca cada prefijo:
            // ese bloque se configura entero como librería, y se marca su nombre.
            const libraries = findOfferedLibraryBlocks(config, text);
            const insideLibrary = (line: number) =>
                libraries.some(block => line >= block.startLine && line <= block.endLine);

            const libraryDiagnostics = libraries.map(block => {
                const diagnostic = new vscode.Diagnostic(
                    new vscode.Range(block.startLine, block.nameStart, block.startLine, block.nameEnd),
                    `${block.name} sin plantilla por ambiente: al cambiar de ambiente sus librerías no cambian como bloque. ` +
                        'Clic derecho → "Analizar JCL" para configurarlo como librería.',
                    vscode.DiagnosticSeverity.Warning
                );

                diagnostic.source = DIAGNOSTIC_SOURCE;
                diagnostic.code = LIBRARY_DIAGNOSTIC_CODE;
                return diagnostic;
            });

            const occurrences = new ReplacementEngine(config)
                .findUnknownPrefixes(text)
                .filter(occurrence => !insideLibrary(occurrence.line));

            this.diagnostics.set(
                document.uri,
                libraryDiagnostics.concat(occurrences
                    .filter(occurrence => occurrence.line < document.lineCount)
                    .map(occurrence => {
                        const diagnostic = new vscode.Diagnostic(
                            new vscode.Range(occurrence.line, occurrence.start, occurrence.line, occurrence.end),
                            `Prefijo ${occurrence.prefix} sin configurar: al cambiar de ambiente este dataset no cambia. ` +
                                'Clic derecho o la bombilla para agregarlo.',
                            vscode.DiagnosticSeverity.Warning
                        );

                        diagnostic.source = DIAGNOSTIC_SOURCE;
                        diagnostic.code = DIAGNOSTIC_CODE;
                        return diagnostic;
                    }))
            );
        } catch (error) {
            // Una configuración con forma inesperada no debe tumbar el editor.
            this.diagnostics.delete(document.uri);
            this.deps.log(`No se pudieron revisar los prefijos: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    /** Muestra las opciones del clic derecho solo sobre un prefijo subrayado. */
    private updateCursorContext(): void {
        const editor = vscode.window.activeTextEditor;
        const onUnknown = editor !== undefined && this.unknownPrefixAt(editor.document, editor.selection.active) !== undefined;

        void vscode.commands.executeCommand('setContext', CURSOR_CONTEXT_KEY, onUnknown);
    }

    private unknownPrefixAt(document: vscode.TextDocument, position: vscode.Position): string | undefined {
        const found = (this.diagnostics.get(document.uri) ?? []).find(diagnostic =>
            diagnostic.code === DIAGNOSTIC_CODE && diagnostic.range.contains(position)
        );

        return found ? document.getText(found.range).toUpperCase() : undefined;
    }

    private countOccurrences(prefix: string): number {
        let total = 0;

        this.diagnostics.forEach((_uri, list) => {
            total += list.filter(diagnostic => diagnostic.message.startsWith(`Prefijo ${prefix} `)).length;
        });

        return total;
    }

    // =====================================================================
    // BOMBILLA (QUICK FIX)
    // =====================================================================

    public provideCodeActions(
        document: vscode.TextDocument,
        _range: vscode.Range,
        context: vscode.CodeActionContext
    ): vscode.CodeAction[] {
        const actions: vscode.CodeAction[] = [];
        const seen = new Set<string>();

        for (const diagnostic of context.diagnostics) {
            if (diagnostic.code === LIBRARY_DIAGNOSTIC_CODE) {
                const name = document.getText(diagnostic.range).toUpperCase();
                const analyze = new vscode.CodeAction(
                    `Configurar ${name} como librería (Analizar JCL)…`,
                    vscode.CodeActionKind.QuickFix
                );

                analyze.command = { command: 'jclSwitcher.analyze', title: analyze.title };
                analyze.diagnostics = [diagnostic];
                analyze.isPreferred = true;
                actions.push(analyze);
                continue;
            }

            if (diagnostic.code !== DIAGNOSTIC_CODE) {
                continue;
            }

            const prefix = document.getText(diagnostic.range).toUpperCase();

            if (seen.has(prefix)) {
                continue;
            }

            seen.add(prefix);

            const args: PrefixCommandArgs = { prefix, uri: document.uri.toString() };

            const add = new vscode.CodeAction(`Agregar prefijo ${prefix} a la configuración…`, vscode.CodeActionKind.QuickFix);
            add.command = { command: 'jclSwitcher.addPrefix', title: add.title, arguments: [args] };
            add.diagnostics = [diagnostic];
            add.isPreferred = true;

            const ignore = new vscode.CodeAction(`Ignorar siempre el prefijo ${prefix}`, vscode.CodeActionKind.QuickFix);
            ignore.command = { command: 'jclSwitcher.ignorePrefix', title: ignore.title, arguments: [args] };
            ignore.diagnostics = [diagnostic];

            actions.push(add, ignore);
        }

        return actions;
    }

    // =====================================================================
    // COMANDOS
    // =====================================================================

    /** El prefijo del argumento, o el del dataset donde está el cursor. */
    private resolvePrefix(args?: PrefixCommandArgs): { prefix?: string; document?: vscode.TextDocument } {
        const editor = vscode.window.activeTextEditor;

        const document = args?.uri
            ? vscode.workspace.textDocuments.find(candidate => candidate.uri.toString() === args.uri)
            : editor?.document;

        if (args?.prefix) {
            return { prefix: extractPrefix(args.prefix), document };
        }

        if (!editor) {
            return { document };
        }

        const selection = editor.selection;

        if (!selection.isEmpty) {
            return { prefix: extractPrefix(editor.document.getText(selection)), document: editor.document };
        }

        const range = editor.document.getWordRangeAtPosition(selection.active, /[A-Za-z0-9@#$][A-Za-z0-9@#$.\-]*/);

        return {
            prefix: range ? extractPrefix(editor.document.getText(range)) : undefined,
            document: editor.document
        };
    }

    private loadForEdit(): Promise<JclEnvironmentsConfig | undefined> {
        return loadConfigForEdit();
    }

    // =====================================================================
    // ESCÁNER DEL JCL ABIERTO
    // =====================================================================

    private async analyze(extensionUri: vscode.Uri): Promise<void> {
        const editor = vscode.window.activeTextEditor;

        if (!editor || !this.deps.isJclFile(editor.document)) {
            vscode.window.showWarningMessage('JCL Switcher: abre un JCL para analizarlo.');
            return;
        }

        const document = editor.document;
        const config = await this.loadForEdit();

        if (!config) {
            return;
        }

        const known = new EnvironmentDetector(config).getKnownEnvironments();
        const environments = known.length > 0 ? known : DEFAULT_ENVIRONMENTS;
        let environment = this.deps.getCurrentEnvironment(document);

        if (!environment || !environments.includes(environment)) {
            environment = await vscode.window.showQuickPick(environments, {
                title: 'Analizar JCL',
                placeHolder: '¿En qué ambiente está este JCL ahora?',
                ignoreFocusOut: true
            });

            if (!environment) {
                return;
            }
        }

        const jclEnvironment = environment;
        const uri = document.uri;
        const key = uri.toString();

        // Enciende las marcas de este JCL mientras su panel de análisis esté abierto.
        this.analyzed.add(key);
        this.update(document);
        this.updateCursorContext();

        openAnalysisWebView(extensionUri, {
            fileName: path.basename(document.fileName),
            onClose: () => {
                this.analyzed.delete(key);
                this.diagnostics.delete(uri);
                this.updateCursorContext();
            },
            analyze: async () => {
                const current = await vscode.workspace.openTextDocument(uri);
                return analyzeJcl(this.deps.getConfig() ?? {}, current.getText(), jclEnvironment);
            },
            save: async choices => {
                const fresh = await this.loadForEdit();

                if (!fresh) {
                    throw new Error('la configuración no se pudo leer.');
                }

                const updated = await applyAnalysisChoices(fresh, choices, (conflict, mapping) =>
                    askOverwrite(conflict, mapping.sourcePrefix)
                );

                if (!updated) {
                    return undefined;
                }

                const savedPath = await saveJclEnvironmentsConfig(updated);
                await this.deps.refreshConfig();
                return savedPath;
            },
            reveal: async line => {
                const target = await vscode.workspace.openTextDocument(uri);
                const position = new vscode.Position(Math.max(0, line - 1), 0);

                await vscode.window.showTextDocument(target, {
                    viewColumn: vscode.ViewColumn.One,
                    selection: new vscode.Range(position, position)
                });
            }
        });
    }

    private async addPrefix(args?: PrefixCommandArgs): Promise<void> {
        const { prefix, document } = this.resolvePrefix(args);

        if (!prefix) {
            vscode.window.showWarningMessage(
                'JCL Switcher: ubica el cursor sobre un dataset (por ejemplo PXPL.BATCH.LOADLIB) para agregar su prefijo.'
            );
            return;
        }

        const config = await this.loadForEdit();

        if (!config) {
            return;
        }

        const existing = findPrefixOwner(config, prefix);

        if (existing !== undefined) {
            vscode.window.showInformationMessage(
                `JCL Switcher: ${prefix} ya está configurado en la tarjeta "${config.prefixMappings![existing].sourcePrefix}".`
            );
            return;
        }

        const known = new EnvironmentDetector(config).getKnownEnvironments();
        const environments = known.length > 0 ? known : DEFAULT_ENVIRONMENTS;

        // ¿A qué ambiente pertenece el prefijo tal como está escrito en el JCL?
        let fromEnvironment = document ? this.deps.getCurrentEnvironment(document) : undefined;

        if (!fromEnvironment || !environments.includes(fromEnvironment)) {
            const picked = await vscode.window.showQuickPick(environments, {
                title: `Agregar prefijo ${prefix}`,
                placeHolder: `¿A qué ambiente corresponde ${prefix} en este JCL?`,
                ignoreFocusOut: true
            });

            if (!picked) {
                return;
            }

            fromEnvironment = picked;
        }

        const targets: Record<string, string> = { [fromEnvironment]: prefix };
        const others = environments.filter(environment => environment !== fromEnvironment);

        for (let index = 0; index < others.length; index++) {
            const environment = others[index];
            const suggestion = suggestPrefix(config, prefix, fromEnvironment, environment);

            const value = await vscode.window.showInputBox({
                title: `Agregar prefijo ${prefix} — ${environment} (${index + 1} de ${others.length})`,
                value: suggestion.value,
                prompt: suggestion.basedOn
                    ? `Sugerido según tu regla ${suggestion.basedOn}. Enter para aceptar, Esc para cancelar.`
                    : `Prefijo de ${prefix} en ${environment}. Enter para aceptar, Esc para cancelar.`,
                ignoreFocusOut: true,
                validateInput: input =>
                    extractPrefix(input) && !input.includes('.')
                        ? undefined
                        : 'Un prefijo tiene de 1 a 8 caracteres (letras, números, @ # $ o -) y empieza con letra.'
            });

            if (value === undefined) {
                return;
            }

            targets[environment] = value.trim().toUpperCase();
        }

        const mapping = { sourcePrefix: prefix, environmentTargets: targets };
        const overwrite = new Set<string>();

        for (const conflict of findPrefixConflicts(config, mapping)) {
            const answer = await askOverwrite(conflict, prefix);

            if (answer === undefined) {
                return;
            }

            if (answer) {
                overwrite.add(conflict.value);
            }
        }

        const pending = this.countOccurrences(prefix);

        await saveJclEnvironmentsConfig(applyPrefixMapping(config, mapping, overwrite));
        await this.deps.refreshConfig();

        const summary = Object.entries(targets)
            .filter(([environment]) => environment !== fromEnvironment)
            .map(([environment, value]) => `${environment}: ${value}`)
            .join(', ');

        const resolved = pending - this.countOccurrences(prefix);

        vscode.window.showInformationMessage(
            `JCL Switcher: ✓ ${prefix} agregado (${summary}).` +
                (resolved > 0 ? ` Marcas resueltas: ${resolved}.` : '')
        );
    }

    private async ignorePrefix(args?: PrefixCommandArgs): Promise<void> {
        const { prefix } = this.resolvePrefix(args);

        if (!prefix) {
            vscode.window.showWarningMessage(
                'JCL Switcher: ubica el cursor sobre un dataset (por ejemplo DB2.SDSNLOAD) para ignorar su prefijo.'
            );
            return;
        }

        const config = await this.loadForEdit();

        if (!config) {
            return;
        }

        await saveJclEnvironmentsConfig(addIgnoredPrefix(config, prefix));
        await this.deps.refreshConfig();

        vscode.window.showInformationMessage(
            `JCL Switcher: ${prefix} se ignorará en todos los JCL (no cambia de ambiente ni se avisa). Puedes quitarlo en el panel, pestaña Prefijos.`
        );
    }
}
