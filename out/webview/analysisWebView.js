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
exports.openAnalysisWebView = openAnalysisWebView;
const vscode = __importStar(require("vscode"));
/** Un solo panel de análisis: al analizar otro JCL se reutiliza. */
let currentPanel;
let currentOptions;
function openAnalysisWebView(extensionUri, options) {
    // El panel deja de mirar el JCL anterior: se apagan sus marcas.
    if (currentOptions && currentOptions !== options) {
        currentOptions.onClose();
    }
    currentOptions = options;
    if (currentPanel) {
        currentPanel.title = `Análisis: ${options.fileName}`;
        currentPanel.reveal(vscode.ViewColumn.Beside);
        void postResult(currentPanel);
        return;
    }
    const panel = vscode.window.createWebviewPanel('jclSwitcherAnalysis', `Análisis: ${options.fileName}`, { viewColumn: vscode.ViewColumn.Beside, preserveFocus: false }, { enableScripts: true, retainContextWhenHidden: true });
    currentPanel = panel;
    panel.onDidDispose(() => {
        currentOptions?.onClose();
        currentPanel = undefined;
        currentOptions = undefined;
    });
    panel.webview.html = getHtml(panel.webview, extensionUri);
    panel.webview.onDidReceiveMessage(async (message) => {
        const options = currentOptions;
        if (!options) {
            return;
        }
        if (message.type === 'ready' || message.type === 'reanalyze') {
            await postResult(panel);
        }
        if (message.type === 'reveal' && Number.isInteger(message.line)) {
            await options.reveal(message.line);
        }
        if (message.type === 'save') {
            try {
                const savedPath = await options.save(message.choices);
                if (savedPath === undefined) {
                    await panel.webview.postMessage({ type: 'saved', ok: false, cancelled: true });
                    return;
                }
                await panel.webview.postMessage({ type: 'saved', ok: true, path: savedPath });
                await postResult(panel);
            }
            catch (error) {
                await panel.webview.postMessage({
                    type: 'saved',
                    ok: false,
                    error: error instanceof Error ? error.message : String(error)
                });
            }
        }
    });
}
async function postResult(panel) {
    if (!currentOptions) {
        return;
    }
    try {
        const result = await currentOptions.analyze();
        await panel.webview.postMessage({ type: 'result', fileName: currentOptions.fileName, result });
    }
    catch (error) {
        await panel.webview.postMessage({
            type: 'error',
            error: error instanceof Error ? error.message : String(error)
        });
    }
}
function getHtml(webview, extensionUri) {
    const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', 'analysisWebView.css'));
    const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', 'analysisWebView.js'));
    const commonUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', 'panelCommon.js'));
    const commonStyleUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', 'panelCommon.css'));
    return /* html */ `
<!DOCTYPE html>
<html lang="es">
<head>
    <meta charset="UTF-8" />
    <meta http-equiv="Content-Security-Policy"
        content="default-src 'none'; style-src ${webview.cspSource}; script-src ${webview.cspSource};" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <link href="${commonStyleUri}" rel="stylesheet" />
    <link href="${styleUri}" rel="stylesheet" />
    <title>JCL Switcher: Análisis</title>
</head>
<body>
    <header>
        <div class="crumb">JCL Switcher › Análisis</div>
        <div class="head">
            <h1 id="file">…</h1>
            <span class="environment"><i id="environment-dot" class="dot"></i>este JCL está en <strong id="environment">…</strong></span>
            <button id="reanalyze" class="link">↻ Volver a analizar</button>
        </div>
    </header>

    <main id="content" aria-live="polite">
        <p class="help">Analizando…</p>
    </main>

    <div class="footer">
        <button id="save" class="primary">Guardar</button>
        <span id="summary" class="summary"></span>
        <span id="status" role="status" aria-live="polite"></span>
        <span id="keep" class="keep"></span>
    </div>

    <script src="${commonUri}"></script>
    <script src="${scriptUri}"></script>
</body>
</html>
`;
}
//# sourceMappingURL=analysisWebView.js.map