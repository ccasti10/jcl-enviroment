"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const assert_1 = __importDefault(require("assert"));
const ruleSuggest_1 = require("../core/ruleSuggest");
const config = () => ({
    prefixMappings: [
        { sourcePrefix: 'PCRE', environmentTargets: { DESARROLLO: 'DCRE', PRODUCCION: 'PCRE', TEST: 'TCRE' } },
        { sourcePrefix: 'PAAA', environmentTargets: { DESARROLLO: 'DAAA', PRODUCCION: 'PAAA', TEST: 'TAAA' } }
    ],
    parameterRules: [{ parameter: 'SYSTEM', values: { DESARROLLO: 'DB2D', PRODUCCION: 'DB2P', TEST: 'DB2T' } }]
});
const AMBIENTES = ['DESARROLLO', 'TEST', 'PRODUCCION'];
describe('ruleSuggest (precargar los demas ambientes)', () => {
    it('debe completar un dataset cambiando solo el prefijo del ambiente', () => {
        const r = (0, ruleSuggest_1.suggestRuleValues)(config(), 'dataset', 'PAAA.NW.PROCESO.COMPLETO.OPC', AMBIENTES);
        assert_1.default.strictEqual(r.from, 'PRODUCCION');
        assert_1.default.deepStrictEqual(r.values, {
            DESARROLLO: 'DAAA.NW.PROCESO.COMPLETO.OPC',
            TEST: 'TAAA.NW.PROCESO.COMPLETO.OPC',
            PRODUCCION: 'PAAA.NW.PROCESO.COMPLETO.OPC'
        });
    });
    it('debe cambiar tambien un valor de ambiente que el dataset lleva por dentro', () => {
        const r = (0, ruleSuggest_1.suggestRuleValues)(config(), 'dataset', 'PAAA.DB2P.RUNLIB.LOAD', AMBIENTES);
        assert_1.default.strictEqual(r.values.DESARROLLO, 'DAAA.DB2D.RUNLIB.LOAD');
        assert_1.default.strictEqual(r.values.TEST, 'TAAA.DB2T.RUNLIB.LOAD');
    });
    it('debe reconocer el ambiente aunque el dataset venga de desarrollo', () => {
        const r = (0, ruleSuggest_1.suggestRuleValues)(config(), 'dataset', 'dcre.nw.x', AMBIENTES);
        assert_1.default.strictEqual(r.from, 'DESARROLLO');
        assert_1.default.strictEqual(r.values.PRODUCCION, 'PCRE.NW.X');
    });
    it('debe deducir el ambiente de un prefijo nuevo por la letra con que empiezan las reglas', () => {
        const r = (0, ruleSuggest_1.suggestRuleValues)(config(), 'dataset', 'PXPL.BATCH.LOADLIB', AMBIENTES);
        assert_1.default.strictEqual(r.from, 'PRODUCCION');
        assert_1.default.strictEqual(r.values.DESARROLLO, 'DXPL.BATCH.LOADLIB');
    });
    it('debe completar un grupo de prefijos nuevo', () => {
        const r = (0, ruleSuggest_1.suggestRuleValues)(config(), 'prefix', 'pxpl', AMBIENTES);
        assert_1.default.deepStrictEqual(r.values, { DESARROLLO: 'DXPL', TEST: 'TXPL', PRODUCCION: 'PXPL' });
        assert_1.default.strictEqual(r.basedOn, 'PCRE → DCRE');
    });
    it('no debe sugerir nada si no puede saber de que ambiente es', () => {
        assert_1.default.deepStrictEqual((0, ruleSuggest_1.suggestRuleValues)(config(), 'dataset', 'ZZZZ.A', AMBIENTES).values, {});
        assert_1.default.deepStrictEqual((0, ruleSuggest_1.suggestRuleValues)({}, 'prefix', 'PXPL', AMBIENTES).values, {});
    });
    it('no debe sugerir nada con un nombre que no es dataset ni prefijo', () => {
        assert_1.default.deepStrictEqual((0, ruleSuggest_1.suggestRuleValues)(config(), 'dataset', 'Datasets de NW', AMBIENTES).values, {});
        assert_1.default.deepStrictEqual((0, ruleSuggest_1.suggestRuleValues)(config(), 'prefix', '', AMBIENTES).values, {});
    });
});
//# sourceMappingURL=ruleSuggest.test.js.map