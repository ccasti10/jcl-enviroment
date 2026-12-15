import assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vm from 'vm';
import { environmentRole, orderEnvironments } from '../core/environmentOrder';

/** media/panelCommon.js corre en los paneles; se ejecuta con vm para probarlo. */
function panelCommon(): any {
    const context: any = {};
    vm.createContext(context);
    vm.runInContext(fs.readFileSync(path.join(process.cwd(), 'media', 'panelCommon.js'), 'utf8'), context);
    return context;
}

const NOMBRES = ['PRODUCCION', 'TEST', 'DESARROLLO', 'PREPROD', 'Producción', 'qa', 'DEV', 'CERT', 'SANDBOX', 'PRD', 'DESA'];

describe('environmentOrder', () => {
    it('debe ordenar los ambientes por ciclo de vida, no alfabeticamente', () => {
        assert.deepStrictEqual(orderEnvironments(['DESARROLLO', 'PRODUCCION', 'TEST']), ['DESARROLLO', 'TEST', 'PRODUCCION']);
        assert.deepStrictEqual(orderEnvironments(['PROD', 'PREPROD', 'QA', 'DEV']), ['DEV', 'QA', 'PREPROD', 'PROD']);
    });

    it('debe dejar los nombres que no reconoce entre test y preproduccion, en su orden', () => {
        assert.deepStrictEqual(orderEnvironments(['PROD', 'ZETA', 'ALFA', 'DEV']), ['DEV', 'ZETA', 'ALFA', 'PROD']);
    });

    it('debe reconocer acentos y minusculas', () => {
        assert.strictEqual(environmentRole('Producción'), 'prod');
        assert.strictEqual(environmentRole('desarrollo'), 'dev');
    });

    it('debe dar lo mismo en el motor y en los paneles', () => {
        const panel = panelCommon();

        for (const nombre of NOMBRES) {
            assert.strictEqual(panel.environmentRole(nombre), environmentRole(nombre), nombre);
        }

        assert.strictEqual(panel.orderEnvironments(NOMBRES).join('|'), orderEnvironments(NOMBRES).join('|'));
    });
});

describe('panelCommon (diferencias)', () => {
    it('debe marcar el calificador entero que cambia, no solo la letra', () => {
        const panel = panelCommon();
        const rango = (valor: string, otros: string[]) => JSON.stringify(panel.diffRange(valor, otros));

        assert.strictEqual(rango('DXPL', ['PXPL']), '[0,4]');
        assert.strictEqual(rango('DXPL.BATCH.LOADLIB', ['PXPL.BATCH.LOADLIB']), '[0,4]');
        assert.strictEqual(rango('DB2.DB2D.RUNLIB.LOAD', ['DB2.DB2P.RUNLIB.LOAD']), '[4,8]');
        assert.strictEqual(rango('DCRE.FTD1.NW.PROCESO', ['PCRE.NW.PROCESO', 'TCRE.NW.PROCESO']), '[0,9]');
        assert.strictEqual(rango('IGUAL', ['IGUAL']), 'null');
        assert.strictEqual(rango('SOLO', []), 'null');
    });

    it('debe armar el espejo linea por linea y escapar el texto', () => {
        const panel = panelCommon();
        const valor = 'DB2.SDSNLOAD\nDXPL.A<B';
        const espejo = panel.diffMirrorHtml(valor, panel.othersByLine(valor, ['DB2.SDSNLOAD\nPXPL.A<B']));

        assert.strictEqual(espejo, 'DB2.SDSNLOAD\n<mark>DXPL</mark>.A&lt;B');
    });

    it('debe marcar entera una linea que no existe en el otro ambiente', () => {
        const panel = panelCommon();
        const valor = 'A.B\nNUEVA.LIB';
        const espejo = panel.diffMirrorHtml(valor, panel.othersByLine(valor, ['A.B']));

        assert.strictEqual(espejo, 'A.B\nNUEVA.LIB', 'sin nada con que comparar no se marca');
    });
});
