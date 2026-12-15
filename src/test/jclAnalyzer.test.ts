import assert from 'assert';
import { analyzeJcl, applyAnalysisChoices, AnalysisChoices, buildLibraryLine } from '../core/jclAnalyzer';
import { JclEnvironmentsConfig } from '../core/config.types';

const config = (): JclEnvironmentsConfig => ({
    prefixMappings: [
        { sourcePrefix: 'PCRE', environmentTargets: { DESARROLLO: 'DCRE', PRODUCCION: 'PCRE', TEST: 'TCRE' } },
        { sourcePrefix: 'PAAA', environmentTargets: { DESARROLLO: 'DAAA', PRODUCCION: 'PAAA', TEST: 'TAAA' } }
    ],
    parameterRules: [
        { parameter: 'CLASS', values: { DESARROLLO: 'D', PRODUCCION: 'A', TEST: 'D' } },
        { parameter: 'SYSTEM', values: { DESARROLLO: 'DB2D', PRODUCCION: 'DB2P', TEST: 'DB2T' } },
        { parameter: 'PLAN', values: { DESARROLLO: 'PDISI', PRODUCCION: 'PPISI', TEST: 'PTISI' } }
    ]
});

const JOBLIB = [
    '//JOBLIB   DD  DSN=DB2.SDSNEXIT,DISP=SHR',
    '//         DD  DSN=DB2.DB2P.RUNLIB.LOAD,DISP=SHR',
    '//         DD  DSN=PXPL.BATCH.LOADLIB,DISP=SHR'
];

const JCL = [
    '//CREJ9025 JOB ,,CLASS=A,MSGCLASS=0,COND=(5,LT)',
    '//* DSN=ZZZZ.EN.COMENTARIO',
    ...JOBLIB,
    '//STEP0010 EXEC PGM=IDCAMS',
    '//SYSIN    DD *',
    '   DELETE  PAAA.NW.J9025.INTERFAZ.TXT  PURGE NONVSAM',
    '/*',
    '//STEP0020 EXEC PGM=IEBGENER',
    '//SYSUT1   DD  DSN=SYS1.DB2P.PARMLIB,DISP=SHR',
    '//STEP0140 EXEC PGM=IKJEFT01',
    '//SYSTSIN  DD *',
    '  DSN SYSTEM(DB2P)',
    "       PLAN(PXYZ) LIB('PXPL.BATCH.LOADLIB')",
    '/*'
].join('\n');

describe('jclAnalyzer', () => {
    const resultado = () => analyzeJcl(config(), JCL, 'PRODUCCION');

    describe('librerias (JOBLIB / STEPLIB)', () => {
        it('debe ofrecer el JOBLIB sin plantilla como libreria, con la lista de cada ambiente', () => {
            const librerias = resultado().libraries;

            assert.strictEqual(librerias.length, 1);
            assert.strictEqual(librerias[0].name, 'JOBLIB');
            assert.deepStrictEqual(librerias[0].lines, [3, 4, 5]);
            assert.deepStrictEqual(librerias[0].rawLines, JOBLIB);
            assert.deepStrictEqual(librerias[0].values, {
                DESARROLLO: ['DB2.SDSNEXIT', 'DB2.DB2D.RUNLIB.LOAD', 'DXPL.BATCH.LOADLIB'],
                PRODUCCION: ['DB2.SDSNEXIT', 'DB2.DB2P.RUNLIB.LOAD', 'PXPL.BATCH.LOADLIB'],
                TEST: ['DB2.SDSNEXIT', 'DB2.DB2T.RUNLIB.LOAD', 'TXPL.BATCH.LOADLIB']
            });
        });

        it('no debe tratar como prefijos ni como datasets sueltos lo que esta dentro del JOBLIB', () => {
            const r = resultado();

            assert.ok(!r.unknownPrefixes.some(p => p.prefix === 'DB2'), 'DB2 solo esta en el JOBLIB');
            assert.deepStrictEqual(r.unknownPrefixes.find(p => p.prefix === 'PXPL')!.lines, [15], 'PXPL solo fuera del JOBLIB');
            assert.ok(!r.embeddedDatasets.some(e => e.dataset === 'DB2.DB2P.RUNLIB.LOAD'));
        });

        it('no debe ofrecer el JOBLIB que ya tiene plantilla, ni reportar sus datasets', () => {
            const conPlantilla = { ...config(), blockTemplates: { JOBLIB: { PRODUCCION: JOBLIB } } };
            const r = analyzeJcl(conPlantilla, JCL, 'PRODUCCION');

            assert.strictEqual(r.libraries.length, 0);
            assert.ok(!r.unknownPrefixes.some(p => p.prefix === 'DB2'));
            assert.deepStrictEqual(r.unknownPrefixes.find(p => p.prefix === 'PXPL')!.lines, [15]);
        });

        it('no debe ofrecer como un solo bloque un STEPLIB que cambia de un paso a otro', () => {
            const texto = [
                '//P1      EXEC PGM=A',
                '//STEPLIB  DD  DSN=PXPL.UNO.LOADLIB,DISP=SHR',
                '//P2      EXEC PGM=B',
                '//STEPLIB  DD  DSN=PXPL.OTRO.LOADLIB,DISP=SHR'
            ].join('\n');
            const r = analyzeJcl(config(), texto, 'PRODUCCION');

            assert.strictEqual(r.libraries.length, 0);
            assert.deepStrictEqual(r.unknownPrefixes.find(p => p.prefix === 'PXPL')!.lines, [2, 4], 'quedan como prefijos');
            assert.ok(r.notes.some(n => n.includes('STEPLIB')), 'debe explicar por que no se ofrece');
        });

        it('debe generar las lineas DD con el mismo formato que la pestana Librerias', () => {
            assert.strictEqual(buildLibraryLine('JOBLIB', 'PROD.BATCH.LOADLIB', true), '//JOBLIB   DD  DSN=PROD.BATCH.LOADLIB,DISP=SHR');
            assert.strictEqual(buildLibraryLine('JOBLIB', 'DB2.AAAA.LOADLIB', false), '//         DD  DSN=DB2.AAAA.LOADLIB,DISP=SHR');
        });
    });

    it('debe juntar cada prefijo sin configurar con sus lineas y sugerencias', () => {
        const pxpl = resultado().unknownPrefixes.find(p => p.prefix === 'PXPL')!;

        assert.deepStrictEqual(resultado().unknownPrefixes.map(p => p.prefix), ['PXPL', 'SYS1']);
        assert.deepStrictEqual(pxpl.values, { DESARROLLO: 'DXPL', PRODUCCION: 'PXPL', TEST: 'TXPL' });
        assert.strictEqual(pxpl.basedOn, 'PCRE → DCRE');
        assert.strictEqual(pxpl.suggestedAction, 'add');
    });

    it('debe sugerir ignorar un prefijo que no se parece a ninguna regla', () => {
        const sys1 = resultado().unknownPrefixes.find(p => p.prefix === 'SYS1')!;

        assert.strictEqual(sys1.suggestedAction, 'ignore');
        assert.deepStrictEqual(sys1.lines, [11]);
    });

    it('debe encontrar el dataset que lleva un valor de ambiente por dentro', () => {
        const encontrados = resultado().embeddedDatasets;

        assert.strictEqual(encontrados.length, 1);
        assert.strictEqual(encontrados[0].dataset, 'SYS1.DB2P.PARMLIB');
        assert.strictEqual(encontrados[0].token, 'DB2P');
        assert.strictEqual(encontrados[0].source, 'SYSTEM');
        assert.deepStrictEqual(encontrados[0].lines, [11]);
        assert.deepStrictEqual(encontrados[0].values, {
            DESARROLLO: 'SYS1.DB2D.PARMLIB',
            PRODUCCION: 'SYS1.DB2P.PARMLIB',
            TEST: 'SYS1.DB2T.PARMLIB'
        });
    });

    it('debe clasificar los parametros configurados, sin regla y con valor fuera de la regla', () => {
        const parametros = resultado().parameters.map(p => `${p.parameter}=${p.value}:${p.status}@${p.lines.join(',')}`);

        assert.deepStrictEqual(parametros, [
            'CLASS=A:configured@1',
            'PLAN=PXYZ:unknownValue@15',
            'SYSTEM=DB2P:configured@14'
        ]);
    });

    it('no debe proponer MSGCLASS, que no cambia entre ambientes', () => {
        assert.ok(!resultado().parameters.some(p => p.parameter === 'MSGCLASS'));
    });

    it('debe proponer sin regla un candidato que aparece en el JCL', () => {
        const sinReglaPlan = { ...config(), parameterRules: config().parameterRules!.filter(r => r.parameter !== 'PLAN') };
        const plan = analyzeJcl(sinReglaPlan, JCL, 'PRODUCCION').parameters.find(p => p.parameter === 'PLAN')!;

        assert.strictEqual(plan.status, 'unconfigured');
        assert.strictEqual(plan.value, 'PXYZ');
    });

    it('no debe tomar nada de los comentarios', () => {
        assert.ok(!resultado().unknownPrefixes.some(p => p.prefix === 'ZZZZ'));
    });

    it('debe listar los prefijos ya configurados que aparecen', () => {
        assert.deepStrictEqual(resultado().configuredPrefixes, ['PAAA']);
    });

    describe('guardar lo seleccionado', () => {
        const eleccion = (): AnalysisChoices => ({
            prefixes: [
                { prefix: 'PXPL', action: 'add', values: { DESARROLLO: 'dxpl', PRODUCCION: 'PXPL', TEST: 'TXPL' } },
                { prefix: 'SYS1', action: 'ignore', values: {} }
            ],
            embeddedDatasets: [
                { dataset: 'SYS1.DB2P.PARMLIB', values: { DESARROLLO: 'SYS1.DB2D.PARMLIB', PRODUCCION: 'SYS1.DB2P.PARMLIB' } }
            ],
            parameters: [
                { parameter: 'MSGCLASS', values: { DESARROLLO: 'X', PRODUCCION: '0' } }
            ],
            libraries: [
                {
                    name: 'JOBLIB',
                    environment: 'PRODUCCION',
                    rawLines: JOBLIB,
                    values: {
                        PRODUCCION: ['DB2.SDSNEXIT', 'DB2.DB2P.RUNLIB.LOAD', 'PXPL.BATCH.LOADLIB'],
                        DESARROLLO: ['DB2.DB2D.RUNLIB.LOAD', 'dxpl.batch.loadlib']
                    }
                }
            ]
        });

        it('debe agregar prefijos, ignorados, datasets completos, parametros y librerias de una vez', async () => {
            const nueva = await applyAnalysisChoices(config(), eleccion(), async () => true);

            assert.ok(nueva);
            assert.deepStrictEqual(nueva.prefixMappings![2], {
                sourcePrefix: 'PXPL',
                environmentTargets: { DESARROLLO: 'DXPL', PRODUCCION: 'PXPL', TEST: 'TXPL' }
            });
            assert.deepStrictEqual(nueva.ignoredPrefixes, ['SYS1']);
            assert.strictEqual(nueva.completeDatasetRules![0].name, 'SYS1.DB2P.PARMLIB');
            assert.deepStrictEqual(nueva.parameterRules![3], { parameter: 'MSGCLASS', values: { DESARROLLO: 'X', PRODUCCION: '0' } });
        });

        it('debe guardar el JOBLIB del ambiente actual tal como esta en el JCL y generar los demas', async () => {
            const nueva = await applyAnalysisChoices(config(), eleccion(), async () => true);

            assert.deepStrictEqual(nueva!.blockTemplates!.JOBLIB.PRODUCCION, JOBLIB);
            assert.deepStrictEqual(nueva!.blockTemplates!.JOBLIB.DESARROLLO, [
                '//JOBLIB   DD  DSN=DB2.DB2D.RUNLIB.LOAD,DISP=SHR',
                '//         DD  DSN=DXPL.BATCH.LOADLIB,DISP=SHR'
            ]);
        });

        it('debe generar tambien el ambiente actual si se le cambiaron las librerias', async () => {
            const cambiada = eleccion();
            cambiada.libraries[0].values.PRODUCCION = ['DB2.SDSNEXIT'];

            const nueva = await applyAnalysisChoices(config(), cambiada, async () => true);

            assert.deepStrictEqual(nueva!.blockTemplates!.JOBLIB.PRODUCCION, ['//JOBLIB   DD  DSN=DB2.SDSNEXIT,DISP=SHR']);
        });

        it('debe preguntar por cada prefijo repetido y no guardar nada si se cancela', async () => {
            const repetido: AnalysisChoices = {
                prefixes: [{ prefix: 'PXPL', action: 'add', values: { PRODUCCION: 'PXPL', TEST: 'TCRE' } }],
                embeddedDatasets: [],
                parameters: [],
                libraries: []
            };
            const preguntas: string[] = [];

            const cancelada = await applyAnalysisChoices(config(), repetido, async conflicto => {
                preguntas.push(`${conflicto.value} en ${conflicto.ownerName}`);
                return undefined;
            });

            assert.deepStrictEqual(preguntas, ['TCRE en PCRE']);
            assert.strictEqual(cancelada, undefined);

            const sobrescrita = await applyAnalysisChoices(config(), repetido, async () => true);

            assert.deepStrictEqual(sobrescrita!.prefixMappings![0].environmentTargets, { DESARROLLO: 'DCRE', PRODUCCION: 'PCRE' });
        });
    });
});
