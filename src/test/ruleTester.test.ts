import assert from 'assert';
import { tryRules } from '../core/ruleTester';
import { JclEnvironmentsConfig } from '../core/config.types';

const config = (): JclEnvironmentsConfig => ({
    prefixMappings: [
        { sourcePrefix: 'PXPL', environmentTargets: { DESARROLLO: 'DXPL', PRODUCCION: 'PXPL', TEST: 'TXPL' } }
    ],
    completeDatasetRules: [
        { name: 'NW', environments: { PRODUCCION: 'PCRE.NW.X', DESARROLLO: 'DCRE.FTD1.NW.X' } }
    ],
    blockTemplates: {
        JOBLIB: {
            PRODUCCION: ['//JOBLIB   DD  DSN=PXPL.BATCH.LOADLIB,DISP=SHR'],
            DESARROLLO: ['//JOBLIB   DD  DSN=DXPL.BATCH.LOADLIB,DISP=SHR', '//         DD  DSN=DB2.DB2D.LOAD,DISP=SHR']
        }
    },
    parameterRules: [{ parameter: 'CLASS', values: { PRODUCCION: 'A', DESARROLLO: 'D', TEST: 'D' } }]
});

const AMBIENTES = ['DESARROLLO', 'TEST', 'PRODUCCION'];
const porAmbiente = (resultado: ReturnType<typeof tryRules>) =>
    Object.fromEntries(resultado.results.map(r => [r.environment, r]));

describe('ruleTester (probador en vivo)', () => {
    it('debe convertir un dataset suelto y decir que regla lo cambio', () => {
        const r = porAmbiente(tryRules(config(), 'PXPL.BATCH.LOADLIB', AMBIENTES));

        assert.strictEqual(r.DESARROLLO.text, 'DXPL.BATCH.LOADLIB');
        assert.deepStrictEqual(r.DESARROLLO.reasons, ['prefijo PXPL']);
        assert.strictEqual(r.TEST.text, 'TXPL.BATCH.LOADLIB');
        assert.strictEqual(r.PRODUCCION.text, 'PXPL.BATCH.LOADLIB');
        assert.strictEqual(r.PRODUCCION.changed, false);
        assert.deepStrictEqual(r.PRODUCCION.reasons, []);
    });

    it('debe tratar como dataset tambien lo escrito con DSN= y conservarlo', () => {
        const r = porAmbiente(tryRules(config(), 'DSN=PXPL.BATCH.LOADLIB', AMBIENTES));

        assert.strictEqual(r.DESARROLLO.text, 'DSN=DXPL.BATCH.LOADLIB');
    });

    it('debe usar la regla de dataset completo antes que la de prefijo', () => {
        const r = porAmbiente(tryRules(config(), 'PCRE.NW.X', AMBIENTES));

        assert.strictEqual(r.DESARROLLO.text, 'DCRE.FTD1.NW.X');
        assert.deepStrictEqual(r.DESARROLLO.reasons, ['dataset completo NW']);
        assert.ok(r.TEST.warnings.some(w => w.includes('TEST')), 'la regla no tiene valor para TEST: debe avisarlo');
    });

    it('debe avisar del prefijo sin configurar', () => {
        const r = porAmbiente(tryRules(config(), 'DB2.SDSNLOAD', AMBIENTES));

        assert.strictEqual(r.DESARROLLO.changed, false);
        assert.deepStrictEqual(r.DESARROLLO.unknownPrefixes, ['DB2']);
    });

    it('debe probar un JCL de varias lineas, con bloques y parametros', () => {
        const jcl = [
            '//CREJ9025 JOB ,,CLASS=A',
            '//JOBLIB   DD  DSN=PXPL.BATCH.LOADLIB,DISP=SHR'
        ].join('\n');
        const r = porAmbiente(tryRules(config(), jcl, AMBIENTES));

        assert.strictEqual(r.DESARROLLO.text, [
            '//CREJ9025 JOB ,,CLASS=D',
            '//JOBLIB   DD  DSN=DXPL.BATCH.LOADLIB,DISP=SHR',
            '//         DD  DSN=DB2.DB2D.LOAD,DISP=SHR'
        ].join('\n'));
        assert.deepStrictEqual(r.DESARROLLO.reasons.sort(), ['bloque JOBLIB', 'parámetro CLASS']);
    });

    it('no debe devolver nada con la entrada vacia', () => {
        assert.deepStrictEqual(tryRules(config(), '   ', AMBIENTES).results, []);
    });

    it('debe usar los ambientes que le pasan, en ese orden', () => {
        const resultado = tryRules(config(), 'PXPL.A', ['PRODUCCION', 'DESARROLLO']);

        assert.deepStrictEqual(resultado.results.map(r => r.environment), ['PRODUCCION', 'DESARROLLO']);
    });
});
