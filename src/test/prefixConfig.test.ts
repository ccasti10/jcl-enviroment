import assert from 'assert';
import {
    addIgnoredPrefix,
    applyPrefixMapping,
    extractPrefix,
    findPrefixConflicts,
    findPrefixOwner,
    suggestPrefix
} from '../core/prefixConfig';
import { JclEnvironmentsConfig } from '../core/config.types';

const config = (): JclEnvironmentsConfig => ({
    prefixMappings: [
        { sourcePrefix: 'PCRE', environmentTargets: { DESARROLLO: 'DCRE', PRODUCCION: 'PCRE', TEST: 'TCRE' } },
        { sourcePrefix: 'EXPL', environmentTargets: { DESARROLLO: 'DESA', PRODUCCION: 'EXPL', TEST: 'TEST' } }
    ],
    parameterRules: [{ parameter: 'CLASS', values: { PRODUCCION: 'A', DESARROLLO: 'D' } }]
});

describe('prefixConfig', () => {
    describe('extractPrefix', () => {
        it('debe sacar el primer calificador del dataset', () => {
            assert.strictEqual(extractPrefix('PXPL.BATCH.LOADLIB'), 'PXPL');
            assert.strictEqual(extractPrefix(" 'pxpl.a.b' "), 'PXPL');
            assert.strictEqual(extractPrefix('PXPL'), 'PXPL');
        });

        it('debe rechazar lo que no puede ser un prefijo de dataset', () => {
            assert.strictEqual(extractPrefix(''), undefined);
            assert.strictEqual(extractPrefix('1ABC.X'), undefined, 'no empieza con numero');
            assert.strictEqual(extractPrefix('DEMASIADOLARGO.X'), undefined, 'maximo 8');
            assert.strictEqual(extractPrefix('&HLQ..X'), undefined, 'simbolico');
        });
    });

    describe('suggestPrefix', () => {
        it('debe seguir el patron de las reglas que cambian solo la primera letra', () => {
            const sugerencia = suggestPrefix(config(), 'PXPL', 'PRODUCCION', 'DESARROLLO');

            assert.strictEqual(sugerencia.value, 'DXPL');
            assert.strictEqual(sugerencia.basedOn, 'PCRE → DCRE');
        });

        it('debe sugerir para test y desde otro ambiente de origen', () => {
            assert.strictEqual(suggestPrefix(config(), 'PXPL', 'PRODUCCION', 'TEST').value, 'TXPL');
            assert.strictEqual(suggestPrefix(config(), 'DXPL', 'DESARROLLO', 'PRODUCCION').value, 'PXPL');
        });

        it('debe dejar el mismo valor cuando ninguna regla aplica', () => {
            const sugerencia = suggestPrefix(config(), 'ZZZZ', 'PRODUCCION', 'DESARROLLO');

            assert.strictEqual(sugerencia.value, 'ZZZZ');
            assert.strictEqual(sugerencia.basedOn, undefined);
        });
    });

    describe('agregar e ignorar', () => {
        it('debe encontrar la tarjeta que ya tiene un prefijo', () => {
            assert.strictEqual(findPrefixOwner(config(), 'tcre'), 0);
            assert.strictEqual(findPrefixOwner(config(), 'EXPL'), 1);
            assert.strictEqual(findPrefixOwner(config(), 'PXPL'), undefined);
        });

        it('debe avisar de los valores nuevos que ya existen en otra tarjeta', () => {
            const conflictos = findPrefixConflicts(config(), {
                sourcePrefix: 'PXPL',
                environmentTargets: { PRODUCCION: 'PXPL', DESARROLLO: 'DXPL', TEST: 'TEST' }
            });

            assert.deepStrictEqual(conflictos, [{ value: 'TEST', owner: 1, ownerName: 'EXPL', environments: ['TEST'] }]);
        });

        it('al sobrescribir debe quitar el valor de la tarjeta anterior y agregar la nueva', () => {
            const nueva = { sourcePrefix: 'PXPL', environmentTargets: { PRODUCCION: 'PXPL', TEST: 'TEST' } };
            const resultado = applyPrefixMapping(config(), nueva, new Set(['TEST']));

            assert.deepStrictEqual(resultado.prefixMappings![1].environmentTargets, { DESARROLLO: 'DESA', PRODUCCION: 'EXPL' });
            assert.deepStrictEqual(resultado.prefixMappings![2], nueva);
        });

        it('al no sobrescribir debe dejar la tarjeta anterior y quitar el valor de la nueva', () => {
            const nueva = { sourcePrefix: 'PXPL', environmentTargets: { PRODUCCION: 'PXPL', TEST: 'TEST' } };
            const resultado = applyPrefixMapping(config(), nueva, new Set());

            assert.strictEqual(resultado.prefixMappings![1].environmentTargets.TEST, 'TEST');
            assert.deepStrictEqual(resultado.prefixMappings![2].environmentTargets, { PRODUCCION: 'PXPL' });
        });

        it('no debe tocar el resto de la configuracion', () => {
            const original = config();
            const resultado = applyPrefixMapping(original, { sourcePrefix: 'PXPL', environmentTargets: { PRODUCCION: 'PXPL' } }, new Set());

            assert.deepStrictEqual(resultado.parameterRules, original.parameterRules);
            assert.strictEqual(original.prefixMappings!.length, 2, 'no debe modificar el objeto original');
        });

        it('debe agregar un prefijo ignorado una sola vez', () => {
            let resultado = addIgnoredPrefix(config(), 'db2');
            resultado = addIgnoredPrefix(resultado, 'DB2');

            assert.deepStrictEqual(resultado.ignoredPrefixes, ['DB2']);
        });
    });
});
