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
exports.notifyConfigChanged = notifyConfigChanged;
exports.openConfigWebView = openConfigWebView;
const vscode = __importStar(require("vscode"));
const ruleTester_1 = require("../core/ruleTester");
const ruleSuggest_1 = require("../core/ruleSuggest");
/** Un solo panel abierto: dos podrían guardar encima uno del otro. */
let currentPanel;
/** Config tal como el panel la tiene cargada o la guardó por última vez. */
let lastSyncedJson;
/**
 * Avisa al panel abierto si la configuración cambió por fuera (a mano en el
 * JSON, o al agregar un prefijo desde el JCL). Guardar desde el panel sin
 * recargar pisaría ese cambio.
 */
function notifyConfigChanged(config) {
    if (!currentPanel || lastSyncedJson === undefined) {
        return;
    }
    if (JSON.stringify(config ?? {}) === lastSyncedJson) {
        return;
    }
    void currentPanel.webview.postMessage({ type: 'externalChange' });
}
function openConfigWebView(extensionUri, loadConfig, onSave) {
    if (currentPanel) {
        currentPanel.reveal();
        return;
    }
    const panel = vscode.window.createWebviewPanel('jclSwitcherConfig', 'JCL Switcher: Configurar Ambientes', vscode.ViewColumn.One, {
        enableScripts: true,
        retainContextWhenHidden: true
    });
    currentPanel = panel;
    panel.onDidDispose(() => {
        currentPanel = undefined;
        lastSyncedJson = undefined;
    });
    panel.webview.html = getHtml(panel.webview, extensionUri);
    panel.webview.onDidReceiveMessage(async (message) => {
        if (message.type === 'ready') {
            try {
                const config = await loadConfig();
                lastSyncedJson = JSON.stringify(config);
                await panel.webview.postMessage({ type: 'load', config });
            }
            catch (error) {
                await panel.webview.postMessage({
                    type: 'loadError',
                    error: error instanceof Error ? error.message : String(error)
                });
            }
        }
        // Probador en vivo: corre el motor con las reglas que el panel tiene en
        // pantalla (aunque no esten guardadas) y devuelve el resultado.
        if (message.type === 'tryRules') {
            try {
                const output = (0, ruleTester_1.tryRules)(message.config ?? {}, String(message.input ?? ''), Array.isArray(message.environments) ? message.environments : []);
                await panel.webview.postMessage({ type: 'tryResult', requestId: message.requestId, output });
            }
            catch (error) {
                await panel.webview.postMessage({
                    type: 'tryResult',
                    requestId: message.requestId,
                    error: error instanceof Error ? error.message : String(error)
                });
            }
        }
        // Precarga: al escribir el nombre de una regla, sugiere los demas ambientes.
        if (message.type === 'suggestRule') {
            try {
                const suggestion = (0, ruleSuggest_1.suggestRuleValues)(message.config ?? {}, message.kind === 'prefix' ? 'prefix' : 'dataset', String(message.name ?? ''), Array.isArray(message.environments) ? message.environments : []);
                await panel.webview.postMessage({ type: 'suggestResult', requestId: message.requestId, ...suggestion });
            }
            catch {
                await panel.webview.postMessage({ type: 'suggestResult', requestId: message.requestId, values: {} });
            }
        }
        if (message.type === 'save') {
            try {
                // Antes de guardar: el guardado dispara la recarga y no debe
                // avisarse a sí mismo como "cambio externo".
                lastSyncedJson = JSON.stringify(message.config);
                const savedPath = await onSave(message.config);
                await panel.webview.postMessage({
                    type: 'saved',
                    ok: true,
                    path: savedPath
                });
                vscode.window.showInformationMessage(`JCL Switcher: configuración guardada en ${savedPath}.`);
            }
            catch (error) {
                const messageText = error instanceof Error
                    ? error.message
                    : String(error);
                await panel.webview.postMessage({
                    type: 'saved',
                    ok: false,
                    error: messageText
                });
                vscode.window.showErrorMessage(`JCL Switcher: no se pudo guardar la configuración. ${messageText}`);
            }
        }
    });
}
function getHtml(webview, extensionUri) {
    const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', 'configWebView.css'));
    const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', 'configWebView.js'));
    // Piezas comunes con el panel de analisis: color por ambiente y diferencias.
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
    <title>JCL Switcher Config</title>
</head>
<body>
<div class="shell">
    <!-- Navegacion lateral, como el indice del editor de Configuracion de VS Code.
         Cada seccion muestra cuantas reglas tiene y cuantos errores. -->
    <nav class="sidenav" aria-label="Secciones de configuración">
        <div class="crumb">JCL Switcher</div>
        <div class="tabs" role="tablist" aria-orientation="vertical" aria-label="Secciones de configuración">
            <button class="tab" id="tabbtn-environments" role="tab" aria-selected="true"
                aria-controls="tab-environments" data-tab="environments"><span class="tab-label">Ambientes</span><span class="tab-count" id="count-environments"></span></button>
            <button class="tab" id="tabbtn-prefix" role="tab" aria-selected="false"
                aria-controls="tab-prefix" data-tab="prefix" tabindex="-1"><span class="tab-label">Prefijos</span><span class="tab-count" id="count-prefix"></span></button>
            <button class="tab" id="tabbtn-complete" role="tab" aria-selected="false"
                aria-controls="tab-complete" data-tab="complete" tabindex="-1"><span class="tab-label">Datasets completos</span><span class="tab-count" id="count-complete"></span></button>
            <button class="tab" id="tabbtn-parameters" role="tab" aria-selected="false"
                aria-controls="tab-parameters" data-tab="parameters" tabindex="-1"><span class="tab-label">Parámetros</span><span class="tab-count" id="count-parameters"></span></button>
            <button class="tab" id="tabbtn-libraries" role="tab" aria-selected="false"
                aria-controls="tab-libraries" data-tab="libraries" tabindex="-1"><span class="tab-label">Librerías</span><span class="tab-count" id="count-libraries"></span></button>
            <button class="tab" id="tabbtn-blocks" role="tab" aria-selected="false"
                aria-controls="tab-blocks" data-tab="blocks" tabindex="-1"><span class="tab-label">Bloques</span><span class="tab-count" id="count-blocks"></span></button>
        </div>
        <div id="env-legend" class="legend" aria-label="Color de cada ambiente"></div>
    </nav>

    <main class="main">
    <header class="toolbar">
        <div class="title">
            <div class="crumb">Configuración</div>
            <h1 id="section-title">Ambientes</h1>
        </div>
        <span id="status" role="status" aria-live="polite"></span>
        <button id="reload" class="link">↻ Recargar</button>
        <button id="save" class="primary">Guardar</button>
    </header>

    <!-- Aviso propio y no confirm(): los dialogos nativos bloquean el webview. -->
    <div id="duplicate-dialog" class="duplicate-dialog hidden" role="alertdialog"
        aria-labelledby="duplicate-title" aria-describedby="duplicate-message">
        <strong id="duplicate-title">Prefijo repetido</strong>
        <p id="duplicate-message"></p>
        <div class="duplicate-actions">
            <button id="duplicate-overwrite" class="primary">Sobrescribir</button>
            <button id="duplicate-keep">No sobrescribir</button>
            <button id="duplicate-cancel">Cancelar</button>
        </div>
    </div>

    <section id="tab-environments" class="tab-content active" role="tabpanel"
        aria-labelledby="tabbtn-environments" tabindex="0">
        <div class="field">
            <label for="environments">Ambientes de tu instalación</label>
            <textarea id="environments" rows="4" placeholder="DESARROLLO, TEST, PRODUCCION"
                aria-describedby="environments-help"></textarea>
        </div>
        <p id="environments-help" class="section-intro">
            Separados por comas o saltos de línea. Estos nombres son los que verás al
            cambiar de ambiente, y los que se usan como claves en el resto de las pestañas.
        </p>
    </section>

    <section id="tab-prefix" class="tab-content" role="tabpanel"
        aria-labelledby="tabbtn-prefix" tabindex="0">
        <p class="section-intro">
            Reemplaza el primer segmento de un dataset: <code>DSN=PCRE.BATCH.LOADLIB</code> pasa a
            <code>DSN=DCRE.BATCH.LOADLIB</code>. Cada fila es un grupo: <strong>cualquiera</strong> de
            sus valores se convierte al del ambiente elegido, así que no hace falta una fila por ambiente.
            Al escribir el grupo, los demás ambientes se precargan según tus reglas.
        </p>
        ${searchBar('prefix', 'Buscar prefijo', 'PCRE')}
        <div id="prefix-head" class="list-head" aria-hidden="true"></div>
        <div id="prefix-list" class="rule-list"></div>
        <button id="add-prefix" class="add">+ Agregar prefijo</button>

        <div class="field ignored-field">
            <label for="ignored-prefixes">Prefijos que se ignoran</label>
            <textarea id="ignored-prefixes" rows="2" placeholder="SYS1, DB2, CEE"
                aria-describedby="ignored-help"></textarea>
        </div>
        <p id="ignored-help" class="section-intro">
            Librerías que son iguales en todos los ambientes. No se cambian y no se
            avisan como prefijos sin configurar. Separados por comas o saltos de línea.
        </p>
    </section>

    <section id="tab-complete" class="tab-content" role="tabpanel"
        aria-labelledby="tabbtn-complete" tabindex="0">
        <p class="section-intro">
            Para datasets cuyo nombre cambia por completo entre ambientes, no solo el prefijo.
            Tienen prioridad sobre los prefijos. Escribe el dataset en el nombre de la regla y los
            ambientes se precargan cambiando solo el prefijo; corrige lo que cambie además.
        </p>
        ${searchBar('complete', 'Buscar dataset', 'NW.EJEMPLO')}
        <div id="complete-head" class="list-head" aria-hidden="true"></div>
        <div id="complete-list" class="rule-list"></div>
        <button id="add-complete" class="add">+ Agregar dataset completo</button>
    </section>

    <section id="tab-parameters" class="tab-content" role="tabpanel"
        aria-labelledby="tabbtn-parameters" tabindex="0">
        <p class="section-intro">
            Para parámetros que no son datasets, como <code>CLASS=</code> en la tarjeta JOB.
        </p>
        ${searchBar('parameter', 'Buscar parámetro', 'CLASS')}
        <div id="parameter-head" class="list-head" aria-hidden="true"></div>
        <div id="parameter-list" class="rule-list"></div>
        <button id="add-parameter" class="add">+ Agregar parámetro</button>
    </section>

    <section id="tab-libraries" class="tab-content" role="tabpanel"
        aria-labelledby="tabbtn-libraries" tabindex="0">
        <p class="section-intro">
            Las librerías que usa cada ambiente. Escribe solo los nombres de los datasets,
            uno por línea, y la extensión arma las líneas <code>DD</code> con el formato y las
            columnas correctas. Cada ambiente puede tener una cantidad distinta de librerías.
        </p>
        ${searchBar('library', 'Buscar librería', 'JOBLIB o LOADLIB')}
        <div id="library-head" class="list-head" aria-hidden="true"></div>
        <div id="library-list" class="rule-list"></div>
        <button id="add-library" class="add">+ Agregar librería</button>
    </section>

    <section id="tab-blocks" class="tab-content" role="tabpanel"
        aria-labelledby="tabbtn-blocks" tabindex="0">
        <p class="section-intro">
            Bloques completos de JCL, escritos a mano línea por línea. Sirven cuando el bloque
            lleva algo que la pestaña <strong>Librerías</strong> no cubre, como un
            <code>DISP</code> distinto de <code>SHR</code> u otros parámetros en la línea.
            Se respetan las columnas tal cual las escribas.
        </p>
        ${searchBar('block', 'Buscar bloque', 'STEPLIB')}
        <div id="block-head" class="list-head" aria-hidden="true"></div>
        <div id="block-list" class="rule-list"></div>
        <button id="add-block" class="add">+ Agregar bloque</button>
    </section>

    <!-- Probador en vivo: usa las reglas que estan en pantalla. -->
    <section class="tester" aria-labelledby="tester-title">
        <div class="tester-head">
            <button id="tester-toggle" class="tester-toggle" aria-expanded="true" aria-controls="tester-body">
                <span class="chevron" aria-hidden="true">▾</span><span id="tester-title">Probar</span>
            </button>
            <span class="tester-hint">Escribe un dataset o pega líneas de JCL. Usa las reglas en pantalla, aunque no estén guardadas.</span>
        </div>
        <div id="tester-body" class="tester-body">
            <label for="tester-input" class="sr-only">Dataset o líneas de JCL para probar</label>
            <textarea id="tester-input" rows="1" spellcheck="false" placeholder="PXPL.BATCH.LOADLIB"></textarea>
            <div id="tester-output" class="tester-output" aria-live="polite"></div>
        </div>
    </section>
    </main>
</div>

    <script src="${commonUri}"></script>
    <script src="${scriptUri}"></script>
</body>
</html>
`;
}
/**
 * Barra de busqueda de una lista. Los cuatro ids comparten prefijo
 * (`prefix-toolbar`, `prefix-search`, `prefix-count`, `prefix-list`) porque
 * media/configWebView.js los deriva del listId; si cambia uno hay que cambiar
 * los helpers searchId/countId/toolbarId de ese archivo.
 *
 * Arranca oculta y el script la muestra solo cuando la lista es larga.
 */
function searchBar(prefix, label, placeholder) {
    return /* html */ `
        <div class="list-toolbar hidden" id="${prefix}-toolbar">
            <div class="field">
                <label for="${prefix}-search">${label}</label>
                <input type="search" id="${prefix}-search"
                    placeholder="${placeholder}" autocomplete="off" />
            </div>
            <span class="list-count" id="${prefix}-count" role="status" aria-live="polite"></span>
        </div>`;
}
//# sourceMappingURL=configWebView.js.map