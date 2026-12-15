"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const assert_1 = __importDefault(require("assert"));
const prefixConfig_1 = require("../core/prefixConfig");
const config = () => ({
    prefixMappings: [
        { sourcePrefix: 'PCRE', environmentTargets: { DESARROLLO: 'DCRE', PRODUCCION: 'PCRE', TEST: 'TCRE' } },
        { sourcePrefix: 'EXPL', environmentTargets: { DESARROLLO: 'DESA', PRODUCCION: 'EXPL', TEST: 'TEST' } }
    ],
    parameterRules: [{ parameter: 'CLASS', values: { PRODUCCION: 'A', DESARROLLO: 'D' } }]
});
describe('prefixConfig', () => {
    describe('extractPrefix', () => {
        it('debe sacar el primer calificador del dataset', () => {
            assert_1.default.strictEqual((0, prefixConfig_1.extractPrefix)('PXPL.BATCH.LOADLIB'), 'PXPL');
            assert_1.default.strictEqual((0, prefixConfig_1.extractPrefix)(" 'pxpl.a.b' "), 'PXPL');
            assert_1.default.strictEqual((0, prefixConfig_1.extractPrefix)('PXPL'), 'PXPL');
        });
        it('debe rechazar lo que no puede ser un prefijo de dataset', () => {
            assert_1.default.strictEqual((0, prefixConfig_1.extractPrefix)(''), undefined);
            assert_1.default.strictEqual((0, prefixConfig_1.extractPrefix)('1ABC.X'), undefined, 'no empieza con numero');
            assert_1.default.strictEqual((0, prefixConfig_1.extractPrefix)('DEMASIADOLARGO.X'), undefined, 'maximo 8');
            assert_1.default.strictEqual((0, prefixConfig_1.extractPrefix)('&HLQ..X'), undefined, 'simbolico');
        });
    });
    describe('suggestPrefix', () => {
        it('debe seguir el patron de las reglas que cambian solo la primera letra', () => {
            const sugerencia = (0, prefixConfig_1.suggestPrefix)(config(), 'PXPL', 'PRODUCCION', 'DESARROLLO');
            assert_1.default.strictEqual(sugerencia.value, 'DXPL');
            assert_1.default.strictEqual(sugerencia.basedOn, 'PCRE → DCRE');
        });
        it('debe sugerir para test y desde otro ambiente de origen', () => {
            assert_1.default.strictEqual((0, prefixConfig_1.suggestPrefix)(config(), 'PXPL', 'PRODUCCION', 'TEST').value, 'TXPL');
            assert_1.default.strictEqual((0, prefixConfig_1.suggestPrefix)(config(), 'DXPL', 'DESARROLLO', 'PRODUCCION').value, 'PXPL');
        });
        it('debe dejar el mismo valor cuando ninguna regla aplica', () => {
            const sugerencia = (0, prefixConfig_1.suggestPrefix)(config(), 'ZZZZ', 'PRODUCCION', 'DESARROLLO');
            assert_1.default.strictEqual(sugerencia.value, 'ZZZZ');
            assert_1.default.strictEqual(sugerencia.basedOn, undefined);
        });
    });
    describe('agregar e ignorar', () => {
        it('debe encontrar la tarjeta que ya tiene un prefijo', () => {
            assert_1.default.strictEqual((0, prefixConfig_1.findPrefixOwner)(config(), 'tcre'), 0);
            assert_1.default.strictEqual((0, prefixConfig_1.findPrefixOwner)(config(), 'EXPL'), 1);
            assert_1.default.strictEqual((0, prefixConfig_1.findPrefixOwner)(config(), 'PXPL'), undefined);
        });
        it('debe avisar de los valores nuevos que ya existen en otra tarjeta', () => {
            const conflictos = (0, prefixConfig_1.findPrefixConflicts)(config(), {
                sourcePrefix: 'PXPL',
                environmentTargets: { PRODUCCION: 'PXPL', DESARROLLO: 'DXPL', TEST: 'TEST' }
            });
            assert_1.default.deepStrictEqual(conflictos, [{ value: 'TEST', owner: 1, ownerName: 'EXPL', environments: ['TEST'] }]);
        });
        it('al sobrescribir debe quitar el valor de la tarjeta anterior y agregar la nueva', () => {
            const nueva = { sourcePrefix: 'PXPL', environmentTargets: { PRODUCCION: 'PXPL', TEST: 'TEST' } };
            const resultado = (0, prefixConfig_1.applyPrefixMapping)(config(), nueva, new Set(['TEST']));
            assert_1.default.deepStrictEqual(resultado.prefixMappings[1].environmentTargets, { DESARROLLO: 'DESA', PRODUCCION: 'EXPL' });
            assert_1.default.deepStrictEqual(resultado.prefixMappings[2], nueva);
        });
        it('al no sobrescribir debe dejar la tarjeta anterior y quitar el valor de la nueva', () => {
            const nueva = { sourcePrefix: 'PXPL', environmentTargets: { PRODUCCION: 'PXPL', TEST: 'TEST' } };
            const resultado = (0, prefixConfig_1.applyPrefixMapping)(config(), nueva, new Set());
            assert_1.default.strictEqual(resultado.prefixMappings[1].environmentTargets.TEST, 'TEST');
            assert_1.default.deepStrictEqual(resultado.prefixMappings[2].environmentTargets, { PRODUCCION: 'PXPL' });
        });
        it('no debe tocar el resto de la configuracion', () => {
            const original = config();
            const resultado = (0, prefixConfig_1.applyPrefixMapping)(original, { sourcePrefix: 'PXPL', environmentTargets: { PRODUCCION: 'PXPL' } }, new Set());
            assert_1.default.deepStrictEqual(resultado.parameterRules, original.parameterRules);
            assert_1.default.strictEqual(original.prefixMappings.length, 2, 'no debe modificar el objeto original');
        });
        it('debe agregar un prefijo ignorado una sola vez', () => {
            let resultado = (0, prefixConfig_1.addIgnoredPrefix)(config(), 'db2');
            resultado = (0, prefixConfig_1.addIgnoredPrefix)(resultado, 'DB2');
            assert_1.default.deepStrictEqual(resultado.ignoredPrefixes, ['DB2']);
        });
    });
});
//# sourceMappingURL=prefixConfig.test.js.map