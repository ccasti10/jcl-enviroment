/**
 * Corre el mismo `tryRules()` que usa el Probador en vivo del panel de
 * configuración, con el jcl-environments.json del repo. Sirve para ver cómo se
 * comporta el motor ante un JCL de prueba sin abrir VS Code.
 *
 *   node pruebas/casos.js            # comparativa por ambiente
 *   node pruebas/casos.js PRODUCCION # sólo ese ambiente, con el texto completo
 */
const fs = require('fs');
const path = require('path');
const { tryRules } = require('../out/core/ruleTester');

const raiz = path.join(__dirname, '..');
const config = JSON.parse(fs.readFileSync(path.join(raiz, 'jcl-environments.json'), 'utf8'));
const jcl = fs.readFileSync(path.join(__dirname, 'casos.jcl'), 'utf8');

const ambientes = Object.keys(config.blockTemplates.JOBLIB);
const solo = process.argv[2];
const salida = solo ? tryRules(config, jcl, [solo]) : tryRules(config, jcl, ambientes);

const ancho = 78;
const linea = (c = '-') => console.log(c.repeat(ancho));

/**
 * Qué líneas del texto convertido son nuevas respecto del original, usando LCS
 * para alinear: las plantillas de bloque cambian la cantidad de líneas y un
 * `a[i] !== b[i]` crudo desalinea todo lo que viene después.
 */
function IndicesCambiados(originales, nuevas) {
    const m = originales.length;
    const n = nuevas.length;
    const tabla = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
    for (let i = m - 1; i >= 0; i--) {
        for (let j = n - 1; j >= 0; j--) {
            tabla[i][j] = originales[i] === nuevas[j]
                ? tabla[i + 1][j + 1] + 1
                : Math.max(tabla[i + 1][j], tabla[i][j + 1]);
        }
    }

    const cambiadas = new Set();
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
        if (originales[i] === nuevas[j]) {
            i++;
            j++;
        } else if (tabla[i + 1][j] >= tabla[i][j + 1]) {
            i++;
        } else {
            cambiadas.add(j);
            j++;
        }
    }
    while (j < n) {
        cambiadas.add(j++);
    }
    return cambiadas;
}

linea('=');
console.log('JCL Switcher — prueba en vivo (mismo motor que el panel)');
linea('=');
console.log(`Config:  jcl-environments.json`);
console.log(`Entrada: pruebas/casos.jcl (${jcl.split('\n').length} líneas)`);
console.log(`Modo:    ${salida.mode === 'jcl' ? 'jcl' : 'dataset'}`);
linea('=');

for (const resultado of salida.results) {
    linea('=');
    console.log(`AMBIENTE: ${resultado.environment}${resultado.changed ? '' : '  (sin cambios)'}`);
    linea('=');

    if (solo) {
        // Con un solo ambiente conviene ver el texto entero, con las líneas
        // cambiadas marcadas contra el original.
        const cambiadas = IndicesCambiados(jcl.split('\n'), resultado.text.split('\n'));
        resultado.text.split('\n').forEach((linea, indice) => {
            console.log(`${cambiadas.has(indice) ? '*' : ' '} ${linea}`);
        });
    } else {
        console.log(`  ¿Cambió?     ${resultado.changed ? 'sí' : 'no'}`);
        console.log(`  Reglas:      ${resultado.reasons.length ? resultado.reasons.join(' | ') : 'ninguna'}`);
        console.log(`  Desconocidos: ${resultado.unknownPrefixes.length ? [...new Set(resultado.unknownPrefixes)].join(', ') : 'ninguno'}`);
        console.log(`  Warnings:    ${resultado.warnings.length ? resultado.warnings.join(' | ') : 'ninguno'}`);
    }
}

linea('=');
console.log('Las líneas con * cambiaron o se agregaron; el resto quedó intacto.');