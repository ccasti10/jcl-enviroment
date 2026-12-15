"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const assert_1 = __importDefault(require("assert"));
const ruleTester_1 = require("../core/ruleTester");
const config = () => ({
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
const porAmbiente = (resultado) => Object.fromEntries(resultado.results.map(r => [r.environment, r]));
describe('ruleTester (probador en vivo)', () => {
    it('debe convertir un dataset suelto y decir que regla lo cambio', () => {
        const r = porAmbiente((0, ruleTester_1.tryRules)(config(), 'PXPL.BATCH.LOADLIB', AMBIENTES));
        assert_1.default.strictEqual(r.DESARROLLO.text, 'DXPL.BATCH.LOADLIB');
        assert_1.default.deepStrictEqual(r.DESARROLLO.reasons, ['prefijo PXPL']);
        assert_1.default.strictEqual(r.TEST.text, 'TXPL.BATCH.LOADLIB');
        assert_1.default.strictEqual(r.PRODUCCION.text, 'PXPL.BATCH.LOADLIB');
        assert_1.default.strictEqual(r.PRODUCCION.changed, false);
        assert_1.default.deepStrictEqual(r.PRODUCCION.reasons, []);
    });
    it('debe tratar como dataset tambien lo escrito con DSN= y conservarlo', () => {
        const r = porAmbiente((0, ruleTester_1.tryRules)(config(), 'DSN=PXPL.BATCH.LOADLIB', AMBIENTES));
        assert_1.default.strictEqual(r.DESARROLLO.text, 'DSN=DXPL.BATCH.LOADLIB');
    });
    it('debe usar la regla de dataset completo antes que la de prefijo', () => {
        const r = porAmbiente((0, ruleTester_1.tryRules)(config(), 'PCRE.NW.X', AMBIENTES));
        assert_1.default.strictEqual(r.DESARROLLO.text, 'DCRE.FTD1.NW.X');
        assert_1.default.deepStrictEqual(r.DESARROLLO.reasons, ['dataset completo NW']);
        assert_1.default.ok(r.TEST.warnings.some(w => w.includes('TEST')), 'la regla no tiene valor para TEST: debe avisarlo');
    });
    it('debe avisar del prefijo sin configurar', () => {
        const r = porAmbiente((0, ruleTester_1.tryRules)(config(), 'DB2.SDSNLOAD', AMBIENTES));
        assert_1.default.strictEqual(r.DESARROLLO.changed, false);
        assert_1.default.deepStrictEqual(r.DESARROLLO.unknownPrefixes, ['DB2']);
    });
    it('debe probar un JCL de varias lineas, con bloques y parametros', () => {
        const jcl = [
            '//CREJ9025 JOB ,,CLASS=A',
            '//JOBLIB   DD  DSN=PXPL.BATCH.LOADLIB,DISP=SHR'
        ].join('\n');
        const r = porAmbiente((0, ruleTester_1.tryRules)(config(), jcl, AMBIENTES));
        assert_1.default.strictEqual(r.DESARROLLO.text, [
            '//CREJ9025 JOB ,,CLASS=D',
            '//JOBLIB   DD  DSN=DXPL.BATCH.LOADLIB,DISP=SHR',
            '//         DD  DSN=DB2.DB2D.LOAD,DISP=SHR'
        ].join('\n'));
        assert_1.default.deepStrictEqual(r.DESARROLLO.reasons.sort(), ['bloque JOBLIB', 'parámetro CLASS']);
    });
    it('no debe devolver nada con la entrada vacia', () => {
        assert_1.default.deepStrictEqual((0, ruleTester_1.tryRules)(config(), '   ', AMBIENTES).results, []);
    });
    it('debe usar los ambientes que le pasan, en ese orden', () => {
        const resultado = (0, ruleTester_1.tryRules)(config(), 'PXPL.A', ['PRODUCCION', 'DESARROLLO']);
        assert_1.default.deepStrictEqual(resultado.results.map(r => r.environment), ['PRODUCCION', 'DESARROLLO']);
    });
});
//# sourceMappingURL=ruleTester.test.js.map