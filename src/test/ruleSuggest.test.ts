import assert from 'assert';
import { suggestRuleValues } from '../core/ruleSuggest';
import { JclEnvironmentsConfig } from '../core/config.types';

const config = (): JclEnvironmentsConfig => ({
    prefixMappings: [
        { sourcePrefix: 'PCRE', environmentTargets: { DESARROLLO: 'DCRE', PRODUCCION: 'PCRE', TEST: 'TCRE' } },
        { sourcePrefix: 'PAAA', environmentTargets: { DESARROLLO: 'DAAA', PRODUCCION: 'PAAA', TEST: 'TAAA' } }
    ],
    parameterRules: [{ parameter: 'SYSTEM', values: { DESARROLLO: 'DB2D', PRODUCCION: 'DB2P', TEST: 'DB2T' } }]
});

const AMBIENTES = ['DESARROLLO', 'TEST', 'PRODUCCION'];

describe('ruleSuggest (precargar los demas ambientes)', () => {
    it('debe completar un dataset cambiando solo el prefijo del ambiente', () => {
        const r = suggestRuleValues(config(), 'dataset', 'PAAA.NW.PROCESO.COMPLETO.OPC', AMBIENTES);

        assert.strictEqual(r.from, 'PRODUCCION');
        assert.deepStrictEqual(r.values, {
            DESARROLLO: 'DAAA.NW.PROCESO.COMPLETO.OPC',
            TEST: 'TAAA.NW.PROCESO.COMPLETO.OPC',
            PRODUCCION: 'PAAA.NW.PROCESO.COMPLETO.OPC'
        });
    });

    it('debe cambiar tambien un valor de ambiente que el dataset lleva por dentro', () => {
        const r = suggestRuleValues(config(), 'dataset', 'PAAA.DB2P.RUNLIB.LOAD', AMBIENTES);

        assert.strictEqual(r.values.DESARROLLO, 'DAAA.DB2D.RUNLIB.LOAD');
        assert.strictEqual(r.values.TEST, 'TAAA.DB2T.RUNLIB.LOAD');
    });

    it('debe reconocer el ambiente aunque el dataset venga de desarrollo', () => {
        const r = suggestRuleValues(config(), 'dataset', 'dcre.nw.x', AMBIENTES);

        assert.strictEqual(r.from, 'DESARROLLO');
        assert.strictEqual(r.values.PRODUCCION, 'PCRE.NW.X');
    });

    it('debe deducir el ambiente de un prefijo nuevo por la letra con que empiezan las reglas', () => {
        const r = suggestRuleValues(config(), 'dataset', 'PXPL.BATCH.LOADLIB', AMBIENTES);

        assert.strictEqual(r.from, 'PRODUCCION');
        assert.strictEqual(r.values.DESARROLLO, 'DXPL.BATCH.LOADLIB');
    });

    it('debe completar un grupo de prefijos nuevo', () => {
        const r = suggestRuleValues(config(), 'prefix', 'pxpl', AMBIENTES);

        assert.deepStrictEqual(r.values, { DESARROLLO: 'DXPL', TEST: 'TXPL', PRODUCCION: 'PXPL' });
        assert.strictEqual(r.basedOn, 'PCRE → DCRE');
    });

    it('no debe sugerir nada si no puede saber de que ambiente es', () => {
        assert.deepStrictEqual(suggestRuleValues(config(), 'dataset', 'ZZZZ.A', AMBIENTES).values, {});
        assert.deepStrictEqual(suggestRuleValues({}, 'prefix', 'PXPL', AMBIENTES).values, {});
    });

    it('no debe sugerir nada con un nombre que no es dataset ni prefijo', () => {
        assert.deepStrictEqual(suggestRuleValues(config(), 'dataset', 'Datasets de NW', AMBIENTES).values, {});
        assert.deepStrictEqual(suggestRuleValues(config(), 'prefix', '', AMBIENTES).values, {});
    });
});
