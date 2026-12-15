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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const assert_1 = __importDefault(require("assert"));
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const vm = __importStar(require("vm"));
const jclAnalyzer_1 = require("../core/jclAnalyzer");
/**
 * media/analysisWebView.js corre en el webview y no pasa por tsc. Se ejecuta con
 * vm sobre un DOM minimo y se prueba renderResultHtml(), que es pura: cada campo
 * con su label, ids unicos, y el ambiente actual fijo.
 */
const SCRIPT_PATH = path.join(process.cwd(), 'media', 'analysisWebView.js');
function loadScript() {
    const element = () => ({
        addEventListener: () => undefined,
        classList: { toggle: () => undefined },
        textContent: '',
        innerHTML: ''
    });
    const context = {
        document: { getElementById: element, querySelectorAll: () => [] },
        window: { addEventListener: () => undefined },
        acquireVsCodeApi: () => ({ postMessage: () => undefined })
    };
    vm.createContext(context);
    // Igual que en el panel: primero las piezas comunes, despues el script.
    vm.runInContext(fs.readFileSync(path.join(process.cwd(), 'media', 'panelCommon.js'), 'utf8'), context);
    vm.runInContext(fs.readFileSync(SCRIPT_PATH, 'utf8'), context);
    return context;
}
const resultado = () => (0, jclAnalyzer_1.analyzeJcl)({
    prefixMappings: [
        { sourcePrefix: 'PCRE', environmentTargets: { DESARROLLO: 'DCRE', PRODUCCION: 'PCRE', TEST: 'TCRE' } }
    ],
    parameterRules: [{ parameter: 'SYSTEM', values: { DESARROLLO: 'DB2D', PRODUCCION: 'DB2P', TEST: 'DB2T' } }]
}, [
    '//CREJ9025 JOB ,,CLASS=A,MSGCLASS=0',
    '//JOBLIB   DD  DSN=DB2.DB2P.RUNLIB.LOAD,DISP=SHR',
    '//         DD  DSN=PXPL.BATCH.LOADLIB,DISP=SHR',
    '//S1       EXEC PGM=IEBGENER',
    '//SYSUT1   DD  DSN=SYS1.DB2P.PARMLIB,DISP=SHR',
    '//SYSUT2   DD  DSN=PXPL.SALIDA,DISP=SHR',
    '//S2       EXEC PGM=IKJEFT01',
    '//SYSTSIN  DD *',
    '  RUN PROGRAM(X) PLAN(PPISI)',
    '/*'
].join('\n'), 'PRODUCCION');
describe('analysisWebView (render)', () => {
    it('debe asociar cada campo con un label que existe y no repetir ids', () => {
        const html = loadScript().renderResultHtml(resultado());
        const fors = [...html.matchAll(/<label for="([^"]+)"/g)].map(m => m[1]);
        const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(m => m[1]);
        assert_1.default.ok(fors.length > 10, `pocos labels: ${fors.length}`);
        for (const target of fors) {
            assert_1.default.ok(ids.includes(target), `el label for="${target}" no apunta a nada`);
        }
        assert_1.default.strictEqual(new Set(ids).size, ids.length, 'ids repetidos');
    });
    it('debe dejar fijo el valor del ambiente actual y editables los demas', () => {
        const html = loadScript().renderResultHtml(resultado());
        const pxpl = html.slice(html.indexOf('data-key="PXPL"'));
        // Entre la etiqueta y el campo va el espejo de las diferencias.
        assert_1.default.ok(/PRODUCCION \(este JCL\)<\/label><div class="diffbox"><div class="mirror"[^>]*>PXPL<\/div><input[^>]*value="PXPL"[^>]*readonly/.test(pxpl), 'PRODUCCION debe ser fijo');
        assert_1.default.ok(/value="DXPL"(?![^>]*readonly)/.test(pxpl), 'DESARROLLO debe ser editable');
    });
    it('debe mostrar el JOBLIB como libreria con un dataset por linea en cada ambiente', () => {
        const html = loadScript().renderResultHtml(resultado());
        const joblib = html.slice(html.indexOf('data-kind="library"'));
        assert_1.default.ok(joblib.includes('data-key="JOBLIB"'));
        assert_1.default.ok(joblib.includes('DB2.DB2D.RUNLIB.LOAD\nDXPL.BATCH.LOADLIB'), 'DESARROLLO sugerido, uno por linea');
        assert_1.default.ok(/data-raw="\[&quot;\/\/JOBLIB/.test(joblib), 'las lineas originales deben viajar para guardarlas tal cual');
    });
    it('debe marcar por defecto librerias, prefijos y datasets, pero no los parametros sin regla', () => {
        const html = loadScript().renderResultHtml(resultado());
        assert_1.default.ok(/id="library-0-on" checked/.test(html));
        assert_1.default.ok(/id="prefix-0-on" checked/.test(html));
        assert_1.default.ok(/id="embedded-0-on" checked/.test(html));
        assert_1.default.ok(/id="parameter-0-on"\s*\/>/.test(html), 'un parametro sin regla no debe venir marcado');
    });
    it('debe marcar en cada ambiente solo lo que cambia respecto del actual, con su color', () => {
        const html = loadScript().renderResultHtml(resultado());
        const pxpl = html.slice(html.indexOf('data-key="PXPL"'));
        assert_1.default.ok(/class="c-env env-dev">[\s\S]*?<div class="mirror"[^>]*><mark>DXPL<\/mark><\/div>/.test(pxpl), 'DESARROLLO: DXPL entero');
        assert_1.default.ok(/class="c-env env-test">[\s\S]*?<div class="mirror"[^>]*><mark>TXPL<\/mark><\/div>/.test(pxpl), 'TEST: TXPL entero');
    });
    it('debe ordenar las columnas por ciclo de vida', () => {
        const html = loadScript().renderResultHtml(resultado());
        const cabecera = html.slice(0, html.indexOf('</thead>'));
        assert_1.default.ok(cabecera.indexOf('DESARROLLO') < cabecera.indexOf('TEST'));
        assert_1.default.ok(cabecera.indexOf('TEST') < cabecera.indexOf('PRODUCCION'));
    });
    it('debe resumir lo pendiente y lo ya configurado', () => {
        const html = loadScript().renderResultHtml(resultado());
        assert_1.default.ok(/class="stat pending">[\s\S]*?<div class="v">\d+/.test(html));
        assert_1.default.ok(/role="progressbar"[^>]*aria-valuenow="\d+"/.test(html));
    });
    it('debe avisar cuando no hay nada pendiente', () => {
        const vacio = (0, jclAnalyzer_1.analyzeJcl)({}, '//X JOB', 'PRODUCCION');
        const html = loadScript().renderResultHtml(vacio);
        assert_1.default.ok(html.includes('Nada pendiente'));
    });
});
//# sourceMappingURL=analysisWebView.test.js.map