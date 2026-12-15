/*
 * Piezas que comparten los dos paneles (configuracion y analisis). Se carga
 * antes que el script de cada panel; las funciones quedan como globales.
 *
 * orderEnvironments/environmentRole son copia de src/core/environmentOrder.ts
 * (los paneles no pasan por tsc). src/test/environmentOrder.test.ts verifica
 * que las dos copias den lo mismo.
 */

const ROLE_RANK = { dev: 0, test: 1, other: 2, pre: 3, prod: 4 };

function roleKey(value) {
    return String(value == null ? '' : value)
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .trim()
        .toUpperCase();
}

function environmentRole(name) {
    const key = roleKey(name);

    if (/^PRE|PREPROD|STAGING|STG/.test(key)) {
        return 'pre';
    }

    if (/PROD|PRD|PRODUCC/.test(key)) {
        return 'prod';
    }

    if (/^DES|^DEV|DESARR|DESA/.test(key)) {
        return 'dev';
    }

    if (/TEST|TST|QA|CERT|UAT|INT|CALIDAD|PRUEBA/.test(key)) {
        return 'test';
    }

    return 'other';
}

/** Desarrollo → Test → (otros) → Preproduccion → Produccion. */
function orderEnvironments(environments) {
    return environments
        .map((name, index) => ({ name, index, rank: ROLE_RANK[environmentRole(name)] }))
        .sort((a, b) => a.rank - b.rank || a.index - b.index)
        .map(entry => entry.name);
}

/** Clase CSS que le da al ambiente su color (--env-color). */
function envClass(name) {
    return `env-${environmentRole(name)}`;
}

/**
 * Parte de `value` que cambia respecto de los demas valores: se recortan el
 * comienzo y el final que tiene en comun con TODOS, y lo que queda se agranda
 * hasta el calificador entero (entre puntos). Devuelve [inicio, fin), o null si
 * no hay nada distinto (o no hay con que comparar).
 *
 *   DXPL.BATCH.LOADLIB contra PXPL...    -> [0, 4]   (DXPL)
 *   DB2.DB2D.RUNLIB.LOAD contra ...DB2P  -> [4, 8]   (DB2D)
 *
 * Calificador entero y no solo la letra: el usuario lee el dataset por partes
 * (prefijo, subsistema, ...), y una sola letra marcada se pierde.
 */
function diffRange(value, others) {
    const text = String(value || '');
    const peers = others.map(other => String(other || '')).filter(other => other.length > 0);

    if (text.length === 0 || peers.length === 0) {
        return null;
    }

    let start = text.length;
    let end = 0;

    for (const peer of peers) {
        if (peer === text) {
            continue;
        }

        let prefix = 0;

        while (prefix < text.length && prefix < peer.length && text[prefix] === peer[prefix]) {
            prefix++;
        }

        let suffix = 0;

        while (
            suffix < text.length - prefix &&
            suffix < peer.length - prefix &&
            text[text.length - 1 - suffix] === peer[peer.length - 1 - suffix]
        ) {
            suffix++;
        }

        start = Math.min(start, prefix);
        end = Math.max(end, text.length - suffix);
    }

    if (start >= end) {
        return null;
    }

    while (start > 0 && text[start - 1] !== '.') {
        start--;
    }

    while (end < text.length && text[end] !== '.') {
        end++;
    }

    return [start, end];
}

/**
 * HTML del "espejo" que va detras de un campo: el mismo texto, invisible, con
 * la parte que cambia marcada. Linea por linea para las listas (librerias).
 * `othersByLine[i]` son los valores con los que se compara la linea i.
 */
function diffMirrorHtml(value, othersByLine) {
    return String(value || '')
        .split('\n')
        .map((line, index) => {
            const range = diffRange(line, othersByLine[index] || []);

            if (!range) {
                return escapeMirror(line);
            }

            return escapeMirror(line.slice(0, range[0])) +
                `<mark>${escapeMirror(line.slice(range[0], range[1]))}</mark>` +
                escapeMirror(line.slice(range[1]));
        })
        .join('\n');
}

function escapeMirror(value) {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

/**
 * Para cada linea de `value`, los valores de la misma linea en los otros
 * campos. Un campo de una sola linea compara con la unica linea de los demas.
 */
function othersByLine(value, otherValues) {
    const lines = String(value || '').split('\n');
    const others = otherValues.map(other => String(other || '').split('\n'));

    return lines.map((_line, index) => others.map(other => other[index]).filter(line => line !== undefined));
}
