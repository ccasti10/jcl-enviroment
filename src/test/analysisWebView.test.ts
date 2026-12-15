import assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vm from 'vm';
import { analyzeJcl } from '../core/jclAnalyzer';

/**
 * media/analysisWebView.js corre en el webview y no pasa por tsc. Se ejecuta con
 * vm sobre un DOM minimo y se prueba renderResultHtml(), que es pura: cada campo
 * con su label, ids unicos, y el ambiente actual fijo.
 */
const SCRIPT_PATH = path.join(process.cwd(), 'media', 'analysisWebView.js');

function loadScript(): any {
    const element = () => ({
        addEventListener: () => undefined,
        classList: { toggle: () => undefined },
        textContent: '',
        innerHTML: ''
    });

    const context: any = {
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

const resultado = () => analyzeJcl(
    {
        prefixMappings: [
            { sourcePrefix: 'PCRE', environmentTargets: { DESARROLLO: 'DCRE', PRODUCCION: 'PCRE', TEST: 'TCRE' } }
        ],
        parameterRules: [{ parameter: 'SYSTEM', values: { DESARROLLO: 'DB2D', PRODUCCION: 'DB2P', TEST: 'DB2T' } }]
    },
    [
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
    ].join('\n'),
    'PRODUCCION'
);

describe('analysisWebView (render)', () => {
    it('debe asociar cada campo con un label que existe y no repetir ids', () => {
        const html: string = loadScript().renderResultHtml(resultado());

        const fors = [...html.matchAll(/<label for="([^"]+)"/g)].map(m => m[1]);
        const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(m => m[1]);

        assert.ok(fors.length > 10, `pocos labels: ${fors.length}`);

        for (const target of fors) {
            assert.ok(ids.includes(target), `el label for="${target}" no apunta a nada`);
        }

        assert.strictEqual(new Set(ids).size, ids.length, 'ids repetidos');
    });

    it('debe dejar fijo el valor del ambiente actual y editables los demas', () => {
        const html: string = loadScript().renderResultHtml(resultado());
        const pxpl = html.slice(html.indexOf('data-key="PXPL"'));

        // Entre la etiqueta y el campo va el espejo de las diferencias.
        assert.ok(/PRODUCCION \(este JCL\)<\/label><div class="diffbox"><div class="mirror"[^>]*>PXPL<\/div><input[^>]*value="PXPL"[^>]*readonly/.test(pxpl), 'PRODUCCION debe ser fijo');
        assert.ok(/value="DXPL"(?![^>]*readonly)/.test(pxpl), 'DESARROLLO debe ser editable');
    });

    it('debe mostrar el JOBLIB como libreria con un dataset por linea en cada ambiente', () => {
        const html: string = loadScript().renderResultHtml(resultado());
        const joblib = html.slice(html.indexOf('data-kind="library"'));

        assert.ok(joblib.includes('data-key="JOBLIB"'));
        assert.ok(joblib.includes('DB2.DB2D.RUNLIB.LOAD\nDXPL.BATCH.LOADLIB'), 'DESARROLLO sugerido, uno por linea');
        assert.ok(/data-raw="\[&quot;\/\/JOBLIB/.test(joblib), 'las lineas originales deben viajar para guardarlas tal cual');
    });

    it('debe marcar por defecto librerias, prefijos y datasets, pero no los parametros sin regla', () => {
        const html: string = loadScript().renderResultHtml(resultado());

        assert.ok(/id="library-0-on" checked/.test(html));
        assert.ok(/id="prefix-0-on" checked/.test(html));
        assert.ok(/id="embedded-0-on" checked/.test(html));
        assert.ok(/id="parameter-0-on"\s*\/>/.test(html), 'un parametro sin regla no debe venir marcado');
    });

    it('debe marcar en cada ambiente solo lo que cambia respecto del actual, con su color', () => {
        const html: string = loadScript().renderResultHtml(resultado());
        const pxpl = html.slice(html.indexOf('data-key="PXPL"'));

        assert.ok(/class="c-env env-dev">[\s\S]*?<div class="mirror"[^>]*><mark>DXPL<\/mark><\/div>/.test(pxpl), 'DESARROLLO: DXPL entero');
        assert.ok(/class="c-env env-test">[\s\S]*?<div class="mirror"[^>]*><mark>TXPL<\/mark><\/div>/.test(pxpl), 'TEST: TXPL entero');
    });

    it('debe ordenar las columnas por ciclo de vida', () => {
        const html: string = loadScript().renderResultHtml(resultado());
        const cabecera = html.slice(0, html.indexOf('</thead>'));

        assert.ok(cabecera.indexOf('DESARROLLO') < cabecera.indexOf('TEST'));
        assert.ok(cabecera.indexOf('TEST') < cabecera.indexOf('PRODUCCION'));
    });

    it('debe resumir lo pendiente y lo ya configurado', () => {
        const html: string = loadScript().renderResultHtml(resultado());

        assert.ok(/class="stat pending">[\s\S]*?<div class="v">\d+/.test(html));
        assert.ok(/role="progressbar"[^>]*aria-valuenow="\d+"/.test(html));
    });

    it('debe avisar cuando no hay nada pendiente', () => {
        const vacio = analyzeJcl({}, '//X JOB', 'PRODUCCION');
        const html: string = loadScript().renderResultHtml(vacio);

        assert.ok(html.includes('Nada pendiente'));
    });
});
