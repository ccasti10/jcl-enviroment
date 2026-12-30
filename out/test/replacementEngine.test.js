"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const assert_1 = __importDefault(require("assert"));
const replacementEngine_1 = require("../core/replacementEngine");
describe('ReplacementEngine', () => {
    const config = {
        prefixMappings: [
            {
                sourcePrefix: 'PROD',
                environmentTargets: {
                    DESARROLLO: 'DESA',
                    TEST: 'TEST',
                    PRODUCCION: 'PROD'
                }
            }
        ],
        completeDatasetRules: [
            {
                name: 'Datasets de NW',
                environments: {
                    PRODUCCION: 'PXXX.NW.EJEMPLO',
                    DESARROLLO: 'DXXX.WWW.NW.EJEMPLO'
                }
            }
        ],
        blockTemplates: {
            JOBLIB: {
                PRODUCCION: [
                    '//JOBLIB   DD  DSN=PROD.BATCH.LOADLIB,DISP=SHR'
                ],
                DESARROLLO: [
                    '//JOBLIB   DD  DSN=DESA.BATCH.LOADLIB,DISP=SHR'
                ]
            }
        },
        parameterRules: [
            {
                parameter: 'CLASS',
                values: {
                    PRODUCCION: 'A',
                    DESARROLLO: 'D',
                    TEST: 'D'
                }
            }
        ]
    };
    it('no debe modificar comentarios', () => {
        const engine = new replacementEngine_1.ReplacementEngine(config);
        const jcl = [
            '//* DSN=PROD.NO.TOUCH',
            '//DD1    DD  DSN=PROD.SI.TOUCH,DISP=SHR'
        ].join('\n');
        const result = engine.applyEnvironmentToText(jcl, 'DESARROLLO');
        assert_1.default.ok(result.text.includes('//* DSN=PROD.NO.TOUCH'));
        assert_1.default.ok(result.text.includes('DSN=DESA.SI.TOUCH'));
    });
    it('no debe modificar data dentro de DD *', () => {
        const engine = new replacementEngine_1.ReplacementEngine(config);
        const jcl = [
            '//SYSIN DD *',
            'DSN=PROD.NO.TOUCH',
            '/*',
            '//DD1    DD  DSN=PROD.SI.TOUCH,DISP=SHR'
        ].join('\n');
        const result = engine.applyEnvironmentToText(jcl, 'DESARROLLO');
        assert_1.default.ok(result.text.includes('DSN=PROD.NO.TOUCH'));
        assert_1.default.ok(result.text.includes('DSN=DESA.SI.TOUCH'));
    });
    it('debe reemplazar bloques JOBLIB completos', () => {
        const engine = new replacementEngine_1.ReplacementEngine(config);
        const jcl = '//JOBLIB   DD  DSN=PROD.BATCH.LOADLIB,DISP=SHR';
        const result = engine.applyEnvironmentToText(jcl, 'DESARROLLO');
        assert_1.default.strictEqual(result.text, '//JOBLIB   DD  DSN=DESA.BATCH.LOADLIB,DISP=SHR');
    });
    it('debe dar prioridad a completeDatasetRules sobre prefixMappings', () => {
        const engine = new replacementEngine_1.ReplacementEngine(config);
        const jcl = '//DD1    DD  DSN=PXXX.NW.EJEMPLO,DISP=SHR';
        const result = engine.applyEnvironmentToText(jcl, 'DESARROLLO');
        assert_1.default.ok(result.text.includes('DXXX.WWW.NW.EJEMPLO'));
    });
    it('debe reportar prefijos desconocidos', () => {
        const engine = new replacementEngine_1.ReplacementEngine(config);
        const jcl = '//DD1    DD  DSN=EEEE.UNKNOWN.DATASET,DISP=SHR';
        const result = engine.applyEnvironmentToText(jcl, 'DESARROLLO');
        assert_1.default.strictEqual(result.replacements, 0);
        assert_1.default.deepStrictEqual(result.unknownPrefixes, ['EEEE']);
    });
    it('debe reemplazar parámetros simples', () => {
        const engine = new replacementEngine_1.ReplacementEngine(config);
        const jcl = '//JOB0001 JOB (ACCT),CLASS=A';
        const result = engine.applyEnvironmentToText(jcl, 'DESARROLLO');
        assert_1.default.ok(result.text.includes('CLASS=D'));
    });
    it('debe reemplazar datasets bare en DELETE/ALTER dentro de SYSIN de un step IDCAMS', () => {
        const engine = new replacementEngine_1.ReplacementEngine(config);
        const jcl = [
            '//STEP01  EXEC PGM=IDCAMS',
            '//SYSIN    DD *',
            '  DELETE PROD.BATCH.LOADLIB',
            '  ALTER  PROD.SI.TOUCH NEWNAME(PROD.SI.TOUCH2)',
            '/*',
            '//DD1    DD  DSN=PROD.SI.TOUCH,DISP=SHR'
        ].join('\n');
        const result = engine.applyEnvironmentToText(jcl, 'DESARROLLO');
        assert_1.default.ok(result.text.includes('DELETE DESA.BATCH.LOADLIB'));
        assert_1.default.ok(result.text.includes('ALTER  DESA.SI.TOUCH'));
        assert_1.default.ok(result.text.includes('DSN=DESA.SI.TOUCH'));
    });
    it('debe reemplazar el dataset de NAME(...) en un DEFINE dentro de SYSIN IDCAMS', () => {
        const engine = new replacementEngine_1.ReplacementEngine(config);
        const jcl = [
            '//STEP01  EXEC PGM=IDCAMS',
            '//SYSIN    DD *',
            '  DEFINE CLUSTER (NAME(PROD.SI.TOUCH) -',
            '  VOLUMES(VOL001))',
            '/*'
        ].join('\n');
        const result = engine.applyEnvironmentToText(jcl, 'DESARROLLO');
        assert_1.default.ok(result.text.includes('NAME(DESA.SI.TOUCH)'));
    });
    it('debe reemplazar el dataset de LIB(...) dentro de SYSTSIN de un step IKJEFT01', () => {
        const engine = new replacementEngine_1.ReplacementEngine(config);
        const jcl = [
            '//STEP01  EXEC PGM=IKJEFT01',
            '//SYSTSIN  DD *',
            '  DSN SYSTEM(DB2P)',
            "   RUN PROGRAM(CREB8617) -",
            "       PLAN(PPISI) LIB('PROD.BATCH.LOADLIB')",
            '   END',
            '/*'
        ].join('\n');
        const result = engine.applyEnvironmentToText(jcl, 'DESARROLLO');
        assert_1.default.ok(result.text.includes("LIB('DESA.BATCH.LOADLIB')"));
    });
    it('debe reemplazar LIB(...) en SYSTSIN aunque el step invoque un PROC sin PGM=', () => {
        const engine = new replacementEngine_1.ReplacementEngine(config);
        const jcl = [
            '//STEP01  EXEC DB2BATCH',
            '//SYSTSIN  DD *',
            '  DSN SYSTEM(DB2P)',
            "       PLAN(PPISI) LIB('PROD.BATCH.LOADLIB')",
            '   END',
            '/*'
        ].join('\n');
        const result = engine.applyEnvironmentToText(jcl, 'DESARROLLO');
        assert_1.default.ok(result.text.includes("LIB('DESA.BATCH.LOADLIB')"));
    });
    it('debe reemplazar SYSTEM(...) y PLAN(...) además del LIB en un bloque SYSTSIN', () => {
        const engine = new replacementEngine_1.ReplacementEngine({
            ...config,
            parameterRules: [
                {
                    parameter: 'SYSTEM',
                    values: { PRODUCCION: 'DB2P', DESARROLLO: 'DB2D' }
                },
                {
                    parameter: 'PLAN',
                    values: { PRODUCCION: 'PPISI', DESARROLLO: 'PDISI' }
                }
            ]
        });
        const jcl = [
            '//STEP01  EXEC PGM=IKJEFT01',
            '//SYSTSIN  DD *',
            '  DSN SYSTEM(DB2P)',
            '   RUN PROGRAM(CREB8617) -',
            "       PLAN(PPISI) LIB('PROD.BATCH.LOADLIB')",
            '   END',
            '/*'
        ].join('\n');
        const result = engine.applyEnvironmentToText(jcl, 'DESARROLLO');
        assert_1.default.ok(result.text.includes('SYSTEM(DB2D)'));
        assert_1.default.ok(result.text.includes('PLAN(PDISI)'));
        assert_1.default.ok(result.text.includes("LIB('DESA.BATCH.LOADLIB')"));
    });
    it('debe reportar las reglas configuradas que no calzaron con nada', () => {
        const engine = new replacementEngine_1.ReplacementEngine(config);
        const jcl = '//DD1    DD  DSN=PROD.SI.TOUCH,DISP=SHR';
        const result = engine.applyEnvironmentToText(jcl, 'DESARROLLO');
        // El prefijo PROD sí calzó; el resto de las reglas no aparecen en el JCL.
        assert_1.default.ok(!result.unusedRules.includes('prefijo "PROD"'));
        assert_1.default.ok(result.unusedRules.includes('parámetro "CLASS"'));
        assert_1.default.ok(result.unusedRules.includes('dataset completo "Datasets de NW"'));
        assert_1.default.ok(result.unusedRules.includes('bloque "JOBLIB"'));
    });
    it('no debe reportar como sin uso una regla que calzó sin cambiar el valor', () => {
        const engine = new replacementEngine_1.ReplacementEngine(config);
        // Ya está en PRODUCCION y se pide PRODUCCION: la regla calza, no cambia nada.
        const jcl = '//JOB0001 JOB (ACCT),CLASS=A';
        const result = engine.applyEnvironmentToText(jcl, 'PRODUCCION');
        assert_1.default.strictEqual(result.replacements, 0);
        assert_1.default.ok(!result.unusedRules.includes('parámetro "CLASS"'));
    });
    it('debe advertir cuando el parámetro aparece con un valor fuera de la regla', () => {
        const engine = new replacementEngine_1.ReplacementEngine(config);
        const jcl = '//JOB0001 JOB (ACCT),CLASS=Z';
        const result = engine.applyEnvironmentToText(jcl, 'DESARROLLO');
        assert_1.default.ok(result.text.includes('CLASS=Z'));
        assert_1.default.ok(result.warnings.some(w => w.includes('CLASS') && w.includes('"Z"')), `warnings inesperadas: ${JSON.stringify(result.warnings)}`);
    });
    it('no debe tocar LIB(...) dentro de un SYSIN que no es SYSTSIN', () => {
        const engine = new replacementEngine_1.ReplacementEngine(config);
        const jcl = [
            '//STEP01  EXEC PGM=IEBGENER',
            '//SYSIN    DD *',
            "  LIB('PROD.NO.TOUCH')",
            '/*'
        ].join('\n');
        const result = engine.applyEnvironmentToText(jcl, 'DESARROLLO');
        assert_1.default.ok(result.text.includes("LIB('PROD.NO.TOUCH')"));
    });
    it('no debe modificar data dentro de DD * de un step que no es IDCAMS', () => {
        const engine = new replacementEngine_1.ReplacementEngine(config);
        const jcl = [
            '//STEP01  EXEC PGM=IEBGENER',
            '//SYSIN    DD *',
            '  DELETE PROD.NO.TOUCH',
            '/*'
        ].join('\n');
        const result = engine.applyEnvironmentToText(jcl, 'DESARROLLO');
        assert_1.default.ok(result.text.includes('DELETE PROD.NO.TOUCH'));
    });
    describe('prefijos desconocidos (ubicacion y prefijos ignorados)', () => {
        const ubicar = (lineas, extra = {}) => new replacementEngine_1.ReplacementEngine({ ...config, ...extra })
            .findUnknownPrefixes(lineas.join('\n'))
            .map(o => `${o.prefix}@${o.line}:${o.start}-${o.end}`);
        it('debe ubicar cada prefijo desconocido con su linea y columnas', () => {
            const ubicados = ubicar([
                '//DD1      DD  DSN=PXPL.BATCH.LOADLIB,DISP=SHR',
                '//DD2      DD  DSN=PROD.CONOCIDO,DISP=SHR',
                '//DEL      EXEC PGM=IDCAMS',
                '//SYSIN    DD *',
                "  DELETE 'PXPL.A.B' PURGE",
                '/*'
            ]);
            assert_1.default.deepStrictEqual(ubicados, ['PXPL@0:19-23', 'PXPL@4:10-14']);
        });
        it('debe ubicar prefijos dentro de LIB(...) de SYSTSIN y de NAME(...) de IDCAMS', () => {
            const ubicados = ubicar([
                '//P1       EXEC PGM=IKJEFT01',
                '//SYSTSIN  DD *',
                "  RUN PROGRAM(X) LIB('PXPL.BATCH.LOADLIB')",
                '/*',
                '//P2       EXEC PGM=IDCAMS',
                '//SYSIN    DD *',
                '  DEFINE CLUSTER (NAME(PAAA.VSAM.KSDS))',
                '/*'
            ]);
            assert_1.default.deepStrictEqual(ubicados, ['PXPL@2:22-26', 'PAAA@6:23-27']);
        });
        it('no debe marcar comentarios ni la data de otros programas', () => {
            const ubicados = ubicar([
                '//* DSN=PXPL.EN.COMENTARIO',
                '//S1       EXEC PGM=SORT',
                '//SYSIN    DD *',
                '  DSN=PXPL.EN.DATA',
                '/*'
            ]);
            assert_1.default.deepStrictEqual(ubicados, []);
        });
        it('no debe marcar los prefijos ignorados, ni en la ubicacion ni al cambiar de ambiente', () => {
            const lineas = [
                '//JOBLIB   DD  DSN=DB2.SDSNLOAD,DISP=SHR',
                '//DD1      DD  DSN=PXPL.BATCH.LOADLIB,DISP=SHR'
            ];
            const extra = { ignoredPrefixes: ['db2 '] };
            assert_1.default.deepStrictEqual(ubicar(lineas, extra), ['PXPL@1:19-23']);
            const resultado = new replacementEngine_1.ReplacementEngine({ ...config, ...extra })
                .applyEnvironmentToText(lineas.join('\n'), 'DESARROLLO');
            assert_1.default.deepStrictEqual(resultado.unknownPrefixes, ['PXPL']);
        });
        it('no debe cambiar el texto al ubicar prefijos', () => {
            // La ubicacion usa el mismo recorrido que el cambio de ambiente, sin
            // reemplazar nada: si reemplazara, las columnas quedarian corridas.
            const ubicados = ubicar([
                '//DD1 DD DSN=PROD.LARGO.NOMBRE,DISP=SHR  DSN=PXPL.A'
            ]);
            assert_1.default.deepStrictEqual(ubicados, ['PXPL@0:45-49']);
        });
    });
    describe('pasos de borrado (DELETE)', () => {
        const convertir = (lineas) => new replacementEngine_1.ReplacementEngine(config).applyEnvironmentToText(lineas.join('\n'), 'DESARROLLO').text;
        it('debe convertir el dataset entre comillas', () => {
            const texto = convertir([
                '//DEL      EXEC PGM=IDCAMS',
                '//SYSIN    DD *',
                "  DELETE 'PROD.A.B' PURGE",
                '/*'
            ]);
            assert_1.default.ok(texto.includes("DELETE 'DESA.A.B' PURGE"), texto);
        });
        it('debe convertir el dataset escrito en la linea siguiente al DELETE', () => {
            const texto = convertir([
                '//DEL      EXEC PGM=IDCAMS',
                '//SYSIN    DD *',
                '  DELETE -',
                '         PROD.A.B -',
                '         PURGE',
                '/*'
            ]);
            assert_1.default.ok(texto.includes('         DESA.A.B -'), texto);
        });
        it('debe convertir todos los datasets de una lista entre parentesis', () => {
            const texto = convertir([
                '//DEL      EXEC PGM=IDCAMS',
                '//SYSIN    DD *',
                "  DELETE (PROD.A.B -",
                "          'PROD.C.D') PURGE",
                '/*'
            ]);
            assert_1.default.ok(texto.includes('DELETE (DESA.A.B -'), texto);
            assert_1.default.ok(texto.includes("'DESA.C.D') PURGE"), texto);
        });
        it('debe aceptar DEL abreviado y el DELETE despues de THEN', () => {
            const texto = convertir([
                '//DEL      EXEC PGM=IDCAMS',
                '//SYSIN    DD *',
                '  DEL PROD.A.B',
                '  IF LASTCC = 0 THEN DELETE PROD.C.D',
                '/*'
            ]);
            assert_1.default.ok(texto.includes('DEL DESA.A.B'), texto);
            assert_1.default.ok(texto.includes('THEN DELETE DESA.C.D'), texto);
        });
        it('no debe confundir las opciones del DELETE con datasets', () => {
            const texto = convertir([
                '//DEL      EXEC PGM=IDCAMS',
                '//SYSIN    DD *',
                '  DELETE PROD.A.B(MIEMBRO) PURGE NONVSAM',
                '  SET MAXCC = 0',
                '/*'
            ]);
            assert_1.default.ok(texto.includes('DELETE DESA.A.B(MIEMBRO) PURGE NONVSAM'), texto);
            assert_1.default.ok(texto.includes('SET MAXCC = 0'), texto);
        });
        it('debe convertir el NEWNAME de un ALTER', () => {
            const texto = convertir([
                '//ALT      EXEC PGM=IDCAMS',
                '//SYSIN    DD *',
                "  ALTER PROD.A.B NEWNAME('PROD.A.C')",
                '/*'
            ]);
            assert_1.default.ok(texto.includes("ALTER DESA.A.B NEWNAME('DESA.A.C')"), texto);
        });
        it('debe convertir el DELETE de un PROC que corre IDCAMS', () => {
            const texto = convertir([
                '//DEL      EXEC BORRAR',
                '//SYSIN    DD *',
                '  DELETE PROD.A.B PURGE',
                '  SET MAXCC = 0',
                '/*'
            ]);
            assert_1.default.ok(texto.includes('DELETE DESA.A.B PURGE'), texto);
        });
        it('debe convertir el DELETE de un SYSIN reemplazado como PASO.SYSIN', () => {
            const texto = convertir([
                '//DEL      EXEC BORRAR',
                '//PASO1.SYSIN DD *',
                '  DELETE PROD.A.B',
                '/*'
            ]);
            assert_1.default.ok(texto.includes('DELETE DESA.A.B'), texto);
        });
        it('no debe tocar el SYSIN de un PROC cuando no son comandos IDCAMS', () => {
            const texto = convertir([
                '//ORD      EXEC ORDENAR',
                '//SYSIN    DD *',
                '  SORT FIELDS=COPY',
                '  DELETE PROD.A.B',
                '/*'
            ]);
            assert_1.default.ok(texto.includes('DELETE PROD.A.B'), texto);
        });
        it('no debe heredar IDCAMS del paso anterior cuando el paso siguiente llama a un PROC', () => {
            const texto = convertir([
                '//PASO1    EXEC PGM=IDCAMS',
                '//SYSIN    DD *',
                '  DELETE PROD.A.B',
                '/*',
                '//PASO2    EXEC MIPROC',
                '//SYSIN    DD *',
                '  DATOS DELETE PROD.C.D',
                '/*'
            ]);
            assert_1.default.ok(texto.includes('DELETE DESA.A.B'), texto);
            assert_1.default.ok(texto.includes('DATOS DELETE PROD.C.D'), texto);
        });
        it('debe convertir el DELETE de TSO dentro de SYSTSIN', () => {
            const texto = convertir([
                '//DEL      EXEC PGM=IKJEFT01',
                '//SYSTSIN  DD *',
                "  DELETE 'PROD.A.B'",
                "  DELETE ('PROD.C.D' 'PROD.E.F')",
                '/*'
            ]);
            assert_1.default.ok(texto.includes("DELETE 'DESA.A.B'"), texto);
            assert_1.default.ok(texto.includes("DELETE ('DESA.C.D' 'DESA.E.F')"), texto);
        });
        it('no debe tomar como dataset lo que esta dentro de un comentario', () => {
            const texto = convertir([
                '//DEL      EXEC PGM=IDCAMS',
                '//SYSIN    DD *',
                '  /* DELETE PROD.NO.TOCAR */',
                '  DELETE PROD.A.B /* BORRA PROD.TAMPOCO */',
                '/*'
            ]);
            assert_1.default.ok(texto.includes('/* DELETE PROD.NO.TOCAR */'), texto);
            assert_1.default.ok(texto.includes('DELETE DESA.A.B /* BORRA PROD.TAMPOCO */'), texto);
        });
    });
    describe('bloques de data en linea de FTP', () => {
        const convertir = (lineas) => new replacementEngine_1.ReplacementEngine(config).applyEnvironmentToText(lineas.join('\n'), 'DESARROLLO').text;
        const ftp = (lineas) => [
            '//STEP0118  EXEC PGM=FTP,PARM=\'(EXIT',
            '//SYSPRINT  DD SYSOUT=*',
            '//INPUT     DD *',
            ...lineas,
            '/*'
        ];
        it('debe convertir el dataset de un PUT', () => {
            const texto = convertir(ftp(["  PUT 'PROD.A.B' REMOTO.TXT"]));
            assert_1.default.ok(texto.includes("PUT 'DESA.A.B' REMOTO.TXT"), texto);
        });
        it('debe convertir el dataset de un GET', () => {
            const texto = convertir(ftp(["  GET 'PROD.A.B' LOCAL.TXT"]));
            assert_1.default.ok(texto.includes("GET 'DESA.A.B' LOCAL.TXT"), texto);
        });
        it('debe convertir el dataset cuando el comando continua en otra linea', () => {
            const texto = convertir(ftp([
                "  PUT 'PROD.A.B' -",
                '      REMOTO.TXT'
            ]));
            assert_1.default.ok(texto.includes("PUT 'DESA.A.B' -"), texto);
            assert_1.default.ok(texto.includes('      REMOTO.TXT'), texto);
        });
        it('no debe tomar el nombre remoto como dataset', () => {
            const texto = convertir(ftp(["  PUT 'PROD.A.B' PROD.REMOTO.TXT"]));
            assert_1.default.ok(texto.includes("PUT 'DESA.A.B' PROD.REMOTO.TXT"), texto);
        });
        it('no debe tocar el CD ni lo que esta en un comentario', () => {
            const texto = convertir(ftp([
                '  CD /TARJCRED/FTP/PROD/CASTI',
                "  PUT 'PROD.A.B' REMOTO.TXT /* PROD.TAMPON */",
                '  /* PUT PROD.NO.TOCAR X */'
            ]));
            assert_1.default.ok(texto.includes('CD /TARJCRED/FTP/PROD/CASTI'), texto);
            assert_1.default.ok(texto.includes("PUT 'DESA.A.B' REMOTO.TXT /* PROD.TAMPON */"), texto);
            assert_1.default.ok(texto.includes('/* PUT PROD.NO.TOCAR X */'), texto);
        });
        it('no debe tocar el INPUT DD * de un paso que no es FTP', () => {
            const texto = convertir([
                '//STEP0010  EXEC PGM=SORT',
                '//SYSIN    DD *',
                "  PUT 'PROD.A.B' REMOTO.TXT",
                '/*'
            ]);
            assert_1.default.ok(texto.includes("PUT 'PROD.A.B' REMOTO.TXT"), texto);
        });
    });
});
//# sourceMappingURL=replacementEngine.test.js.map