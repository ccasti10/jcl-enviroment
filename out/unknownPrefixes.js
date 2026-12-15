"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.UnknownPrefixFeature = void 0;
const vscode = __importStar(require("vscode"));
const fs = __importStar(require("fs/promises"));
const path = __importStar(require("path"));
const replacementEngine_1 = require("./core/replacementEngine");
const environmentDetector_1 = require("./core/environmentDetector");
const jclAnalyzer_1 = require("./core/jclAnalyzer");
const analysisWebView_1 = require("./webview/analysisWebView");
const prefixConfig_1 = require("./core/prefixConfig");
const configLoader_1 = require("./core/configLoader");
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
/**
 * Lee la configuración del disco justo antes de modificarla, para no pisar
 * cambios hechos a mano. Si el archivo existe pero no se puede leer, no
 * sigue: escribir encima borraría todas las reglas.
 */
async function loadConfigForEdit() {
    const fresh = await (0, configLoader_1.loadJclEnvironmentsConfig)();
    if (fresh) {
        return fresh;
    }
    const filePath = await (0, configLoader_1.resolveConfigFilePath)();
    if (filePath) {
        try {
            await fs.access(filePath);
            vscode.window.showErrorMessage('JCL Switcher: jcl-environments.json tiene un error y no se puede leer. Corrígelo antes de agregar reglas, para no perder las que tiene.');
            return undefined;
        }
        catch {
            // No existe: se crea uno nuevo.
        }
    }
    return {};
}
/** true sobrescribe, false deja la tarjeta anterior, undefined cancela. */
async function askOverwrite(conflict, newName) {
    const where = conflict.environments.length > 0 ? ` (${conflict.environments.join(', ')})` : '';
    const choice = await vscode.window.showWarningMessage(`El prefijo ${conflict.value} ya existe en la tarjeta "${conflict.ownerName}"${where}. ¿Sobrescribir?`, {
        modal: true,
        detail: `Sobrescribir lo deja en ${newName} y lo quita de "${conflict.ownerName}". No sobrescribir lo deja en "${conflict.ownerName}".`
    }, 'Sobrescribir', 'No sobrescribir');
    return choice === undefined ? undefined : choice === 'Sobrescribir';
}
class UnknownPrefixFeature {
    deps;
    static providedCodeActionKinds = [vscode.CodeActionKind.QuickFix];
    diagnostics = vscode.languages.createDiagnosticCollection('jclSwitcher');
    timers = new Map();
    /**
     * Documentos con el análisis encendido. Al abrir un JCL no se marca nada:
     * las marcas aparecen solo con "Analizar JCL" y se van al cerrar su panel.
     */
    analyzed = new Set();
    constructor(deps) {
        this.deps = deps;
    }
    register(context) {
        context.subscriptions.push(this.diagnostics, vscode.commands.registerCommand('jclSwitcher.addPrefix', (args) => this.addPrefix(args)), vscode.commands.registerCommand('jclSwitcher.ignorePrefix', (args) => this.ignorePrefix(args)), vscode.commands.registerCommand('jclSwitcher.analyze', () => this.analyze(context.extensionUri)), vscode.languages.registerCodeActionsProvider([{ language: 'jcl' }, { pattern: '**/*.{jcl,JCL,jclinc,proc,prc}' }], this, { providedCodeActionKinds: UnknownPrefixFeature.providedCodeActionKinds }), vscode.workspace.onDidOpenTextDocument(document => this.update(document)), vscode.workspace.onDidChangeTextDocument(event => this.scheduleUpdate(event.document)), vscode.workspace.onDidCloseTextDocument(document => {
            this.analyzed.delete(document.uri.toString());
            this.diagnostics.delete(document.uri);
            this.cancelTimer(document);
        }), vscode.window.onDidChangeActiveTextEditor(() => this.updateCursorContext()), vscode.window.onDidChangeTextEditorSelection(() => this.updateCursorContext()), { dispose: () => this.timers.forEach(timer => clearTimeout(timer)) });
        this.updateAll();
    }
    /** Vuelve a revisar todos los JCL abiertos (por ejemplo, al cambiar la config). */
    updateAll() {
        vscode.workspace.textDocuments.forEach(document => this.update(document));
        this.updateCursorContext();
    }
    // =====================================================================
    // SUBRAYADO Y PANEL PROBLEMAS
    // =====================================================================
    scheduleUpdate(document) {
        if (!this.deps.isJclFile(document)) {
            return;
        }
        this.cancelTimer(document);
        this.timers.set(document.uri.toString(), setTimeout(() => {
            this.timers.delete(document.uri.toString());
            this.update(document);
            this.updateCursorContext();
        }, 400));
    }
    cancelTimer(document) {
        const key = document.uri.toString();
        const timer = this.timers.get(key);
        if (timer) {
            clearTimeout(timer);
            this.timers.delete(key);
        }
    }
    update(document) {
        const config = this.deps.getConfig();
        if (!config || !this.deps.isJclFile(document) || !this.analyzed.has(document.uri.toString())) {
            this.diagnostics.delete(document.uri);
            return;
        }
        try {
            const text = document.getText();
            // Dentro de un JOBLIB/STEPLIB sin plantilla no se marca cada prefijo:
            // ese bloque se configura entero como librería, y se marca su nombre.
            const libraries = (0, jclAnalyzer_1.findOfferedLibraryBlocks)(config, text);
            const insideLibrary = (line) => libraries.some(block => line >= block.startLine && line <= block.endLine);
            const libraryDiagnostics = libraries.map(block => {
                const diagnostic = new vscode.Diagnostic(new vscode.Range(block.startLine, block.nameStart, block.startLine, block.nameEnd), `${block.name} sin plantilla por ambiente: al cambiar de ambiente sus librerías no cambian como bloque. ` +
                    'Clic derecho → "Analizar JCL" para configurarlo como librería.', vscode.DiagnosticSeverity.Warning);
                diagnostic.source = DIAGNOSTIC_SOURCE;
                diagnostic.code = LIBRARY_DIAGNOSTIC_CODE;
                return diagnostic;
            });
            const occurrences = new replacementEngine_1.ReplacementEngine(config)
                .findUnknownPrefixes(text)
                .filter(occurrence => !insideLibrary(occurrence.line));
            this.diagnostics.set(document.uri, libraryDiagnostics.concat(occurrences
                .filter(occurrence => occurrence.line < document.lineCount)
                .map(occurrence => {
                const diagnostic = new vscode.Diagnostic(new vscode.Range(occurrence.line, occurrence.start, occurrence.line, occurrence.end), `Prefijo ${occurrence.prefix} sin configurar: al cambiar de ambiente este dataset no cambia. ` +
                    'Clic derecho o la bombilla para agregarlo.', vscode.DiagnosticSeverity.Warning);
                diagnostic.source = DIAGNOSTIC_SOURCE;
                diagnostic.code = DIAGNOSTIC_CODE;
                return diagnostic;
            })));
        }
        catch (error) {
            // Una configuración con forma inesperada no debe tumbar el editor.
            this.diagnostics.delete(document.uri);
            this.deps.log(`No se pudieron revisar los prefijos: ${error instanceof Error ? error.message : String(error)}`);
        }
    }
    /** Muestra las opciones del clic derecho solo sobre un prefijo subrayado. */
    updateCursorContext() {
        const editor = vscode.window.activeTextEditor;
        const onUnknown = editor !== undefined && this.unknownPrefixAt(editor.document, editor.selection.active) !== undefined;
        void vscode.commands.executeCommand('setContext', CURSOR_CONTEXT_KEY, onUnknown);
    }
    unknownPrefixAt(document, position) {
        const found = (this.diagnostics.get(document.uri) ?? []).find(diagnostic => diagnostic.code === DIAGNOSTIC_CODE && diagnostic.range.contains(position));
        return found ? document.getText(found.range).toUpperCase() : undefined;
    }
    countOccurrences(prefix) {
        let total = 0;
        this.diagnostics.forEach((_uri, list) => {
            total += list.filter(diagnostic => diagnostic.message.startsWith(`Prefijo ${prefix} `)).length;
        });
        return total;
    }
    // =====================================================================
    // BOMBILLA (QUICK FIX)
    // =====================================================================
    provideCodeActions(document, _range, context) {
        const actions = [];
        const seen = new Set();
        for (const diagnostic of context.diagnostics) {
            if (diagnostic.code === LIBRARY_DIAGNOSTIC_CODE) {
                const name = document.getText(diagnostic.range).toUpperCase();
                const analyze = new vscode.CodeAction(`Configurar ${name} como librería (Analizar JCL)…`, vscode.CodeActionKind.QuickFix);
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
            const args = { prefix, uri: document.uri.toString() };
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
    resolvePrefix(args) {
        const editor = vscode.window.activeTextEditor;
        const document = args?.uri
            ? vscode.workspace.textDocuments.find(candidate => candidate.uri.toString() === args.uri)
            : editor?.document;
        if (args?.prefix) {
            return { prefix: (0, prefixConfig_1.extractPrefix)(args.prefix), document };
        }
        if (!editor) {
            return { document };
        }
        const selection = editor.selection;
        if (!selection.isEmpty) {
            return { prefix: (0, prefixConfig_1.extractPrefix)(editor.document.getText(selection)), document: editor.document };
        }
        const range = editor.document.getWordRangeAtPosition(selection.active, /[A-Za-z0-9@#$][A-Za-z0-9@#$.\-]*/);
        return {
            prefix: range ? (0, prefixConfig_1.extractPrefix)(editor.document.getText(range)) : undefined,
            document: editor.document
        };
    }
    loadForEdit() {
        return loadConfigForEdit();
    }
    // =====================================================================
    // ESCÁNER DEL JCL ABIERTO
    // =====================================================================
    async analyze(extensionUri) {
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
        const known = new environmentDetector_1.EnvironmentDetector(config).getKnownEnvironments();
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
        (0, analysisWebView_1.openAnalysisWebView)(extensionUri, {
            fileName: path.basename(document.fileName),
            onClose: () => {
                this.analyzed.delete(key);
                this.diagnostics.delete(uri);
                this.updateCursorContext();
            },
            analyze: async () => {
                const current = await vscode.workspace.openTextDocument(uri);
                return (0, jclAnalyzer_1.analyzeJcl)(this.deps.getConfig() ?? {}, current.getText(), jclEnvironment);
            },
            save: async (choices) => {
                const fresh = await this.loadForEdit();
                if (!fresh) {
                    throw new Error('la configuración no se pudo leer.');
                }
                const updated = await (0, jclAnalyzer_1.applyAnalysisChoices)(fresh, choices, (conflict, mapping) => askOverwrite(conflict, mapping.sourcePrefix));
                if (!updated) {
                    return undefined;
                }
                const savedPath = await (0, configLoader_1.saveJclEnvironmentsConfig)(updated);
                await this.deps.refreshConfig();
                return savedPath;
            },
            reveal: async (line) => {
                const target = await vscode.workspace.openTextDocument(uri);
                const position = new vscode.Position(Math.max(0, line - 1), 0);
                await vscode.window.showTextDocument(target, {
                    viewColumn: vscode.ViewColumn.One,
                    selection: new vscode.Range(position, position)
                });
            }
        });
    }
    async addPrefix(args) {
        const { prefix, document } = this.resolvePrefix(args);
        if (!prefix) {
            vscode.window.showWarningMessage('JCL Switcher: ubica el cursor sobre un dataset (por ejemplo PXPL.BATCH.LOADLIB) para agregar su prefijo.');
            return;
        }
        const config = await this.loadForEdit();
        if (!config) {
            return;
        }
        const existing = (0, prefixConfig_1.findPrefixOwner)(config, prefix);
        if (existing !== undefined) {
            vscode.window.showInformationMessage(`JCL Switcher: ${prefix} ya está configurado en la tarjeta "${config.prefixMappings[existing].sourcePrefix}".`);
            return;
        }
        const known = new environmentDetector_1.EnvironmentDetector(config).getKnownEnvironments();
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
        const targets = { [fromEnvironment]: prefix };
        const others = environments.filter(environment => environment !== fromEnvironment);
        for (let index = 0; index < others.length; index++) {
            const environment = others[index];
            const suggestion = (0, prefixConfig_1.suggestPrefix)(config, prefix, fromEnvironment, environment);
            const value = await vscode.window.showInputBox({
                title: `Agregar prefijo ${prefix} — ${environment} (${index + 1} de ${others.length})`,
                value: suggestion.value,
                prompt: suggestion.basedOn
                    ? `Sugerido según tu regla ${suggestion.basedOn}. Enter para aceptar, Esc para cancelar.`
                    : `Prefijo de ${prefix} en ${environment}. Enter para aceptar, Esc para cancelar.`,
                ignoreFocusOut: true,
                validateInput: input => (0, prefixConfig_1.extractPrefix)(input) && !input.includes('.')
                    ? undefined
                    : 'Un prefijo tiene de 1 a 8 caracteres (letras, números, @ # $ o -) y empieza con letra.'
            });
            if (value === undefined) {
                return;
            }
            targets[environment] = value.trim().toUpperCase();
        }
        const mapping = { sourcePrefix: prefix, environmentTargets: targets };
        const overwrite = new Set();
        for (const conflict of (0, prefixConfig_1.findPrefixConflicts)(config, mapping)) {
            const answer = await askOverwrite(conflict, prefix);
            if (answer === undefined) {
                return;
            }
            if (answer) {
                overwrite.add(conflict.value);
            }
        }
        const pending = this.countOccurrences(prefix);
        await (0, configLoader_1.saveJclEnvironmentsConfig)((0, prefixConfig_1.applyPrefixMapping)(config, mapping, overwrite));
        await this.deps.refreshConfig();
        const summary = Object.entries(targets)
            .filter(([environment]) => environment !== fromEnvironment)
            .map(([environment, value]) => `${environment}: ${value}`)
            .join(', ');
        const resolved = pending - this.countOccurrences(prefix);
        vscode.window.showInformationMessage(`JCL Switcher: ✓ ${prefix} agregado (${summary}).` +
            (resolved > 0 ? ` Marcas resueltas: ${resolved}.` : ''));
    }
    async ignorePrefix(args) {
        const { prefix } = this.resolvePrefix(args);
        if (!prefix) {
            vscode.window.showWarningMessage('JCL Switcher: ubica el cursor sobre un dataset (por ejemplo DB2.SDSNLOAD) para ignorar su prefijo.');
            return;
        }
        const config = await this.loadForEdit();
        if (!config) {
            return;
        }
        await (0, configLoader_1.saveJclEnvironmentsConfig)((0, prefixConfig_1.addIgnoredPrefix)(config, prefix));
        await this.deps.refreshConfig();
        vscode.window.showInformationMessage(`JCL Switcher: ${prefix} se ignorará en todos los JCL (no cambia de ambiente ni se avisa). Puedes quitarlo en el panel, pestaña Prefijos.`);
    }
}
exports.UnknownPrefixFeature = UnknownPrefixFeature;
//# sourceMappingURL=unknownPrefixes.js.map