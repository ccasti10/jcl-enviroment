"use strict";
/**
 * Orden y "rol" de los ambientes según su nombre. Los ambientes no son una
 * lista fija (salen de la configuración), así que se reconocen por palabras
 * habituales: DES/DEV, TEST/QA/CERT, PRE, PROD. Lo que no se reconoce queda
 * entre test y preproducción, en el orden en que llegó.
 *
 * La misma regla está copiada en media/panelCommon.js para los paneles (que no
 * pasan por tsc); src/test/environmentOrder.test.ts verifica que coincidan.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.environmentRole = environmentRole;
exports.orderEnvironments = orderEnvironments;
const RANK = { dev: 0, test: 1, other: 2, pre: 3, prod: 4 };
function normalize(value) {
    return String(value ?? '')
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .trim()
        .toUpperCase();
}
function environmentRole(name) {
    const key = normalize(name);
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
/** Desarrollo → Test → (otros) → Preproducción → Producción; estable dentro de cada rol. */
function orderEnvironments(environments) {
    return environments
        .map((name, index) => ({ name, index, rank: RANK[environmentRole(name)] }))
        .sort((a, b) => a.rank - b.rank || a.index - b.index)
        .map(entry => entry.name);
}
//# sourceMappingURL=environmentOrder.js.map