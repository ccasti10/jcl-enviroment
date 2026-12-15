"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.normalizePrefix = normalizePrefix;
exports.extractPrefix = extractPrefix;
exports.suggestPrefix = suggestPrefix;
exports.findPrefixOwner = findPrefixOwner;
exports.findPrefixConflicts = findPrefixConflicts;
exports.applyPrefixMapping = applyPrefixMapping;
exports.addIgnoredPrefix = addIgnoredPrefix;
/**
 * Operaciones sobre la configuración para agregar o ignorar un prefijo desde el
 * editor. No dependen de VS Code: el diálogo lo arma extension.ts y esto solo
 * calcula. Nunca modifican el objeto recibido.
 */
const PREFIX_REGEX = /^[A-Za-z@#$][A-Za-z0-9@#$\-]{0,7}$/;
/** Mismo criterio que el motor: mayúsculas, sin acentos ni espacios. */
function normalizePrefix(value) {
    return String(value ?? '')
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .trim()
        .toUpperCase();
}
/**
 * Primer calificador de un dataset (lo que hay antes del primer punto), o
 * undefined si no puede ser un prefijo: empieza con número, pasa de 8
 * caracteres o es un simbólico (&HLQ).
 */
function extractPrefix(text) {
    const cleaned = String(text ?? '').trim().replace(/^'/, '').replace(/'$/, '');
    const prefix = cleaned.split('.')[0];
    return PREFIX_REGEX.test(prefix) ? prefix.toUpperCase() : undefined;
}
function valueForEnvironment(record, environment) {
    const wanted = normalizePrefix(environment);
    for (const [key, value] of Object.entries(record ?? {})) {
        if (normalizePrefix(key) === wanted) {
            return value;
        }
    }
    return undefined;
}
/**
 * Sugiere el valor de un prefijo en otro ambiente imitando las reglas que ya
 * existen. De PCRE → DCRE aprende "la P inicial pasa a D", así que PXPL → DXPL.
 * Gana la transformación que más reglas respaldan; si ninguna aplica, sugiere
 * el mismo prefijo.
 */
function suggestPrefix(config, prefix, fromEnvironment, toEnvironment) {
    const wanted = normalizePrefix(prefix);
    const votes = new Map();
    for (const mapping of config.prefixMappings ?? []) {
        const from = normalizePrefix(valueForEnvironment(mapping.environmentTargets, fromEnvironment));
        const to = normalizePrefix(valueForEnvironment(mapping.environmentTargets, toEnvironment));
        if (!from || !to || from === to) {
            continue;
        }
        // Parte final que comparten (CRE en PCRE/DCRE): lo que cambia es lo de adelante.
        let shared = 0;
        while (shared < Math.min(from.length, to.length) &&
            from[from.length - 1 - shared] === to[to.length - 1 - shared]) {
            shared++;
        }
        const fromHead = from.slice(0, from.length - shared);
        const toHead = to.slice(0, to.length - shared);
        if (!fromHead || !wanted.startsWith(fromHead) || wanted === from) {
            continue;
        }
        const value = toHead + wanted.slice(fromHead.length);
        if (!PREFIX_REGEX.test(value)) {
            continue;
        }
        const current = votes.get(value);
        votes.set(value, {
            count: (current?.count ?? 0) + 1,
            basedOn: current?.basedOn ?? `${from} → ${to}`
        });
    }
    let best = { value: wanted };
    let bestCount = 0;
    for (const [value, vote] of votes) {
        if (vote.count > bestCount) {
            best = { value, basedOn: vote.basedOn };
            bestCount = vote.count;
        }
    }
    return best;
}
function mappingValues(mapping) {
    return [mapping.sourcePrefix, ...Object.values(mapping.environmentTargets ?? {})]
        .map(normalizePrefix)
        .filter(value => value.length > 0);
}
/** Tarjeta que ya reconoce ese prefijo (por su nombre o por algún ambiente). */
function findPrefixOwner(config, prefix) {
    const wanted = normalizePrefix(prefix);
    const index = (config.prefixMappings ?? []).findIndex(mapping => mappingValues(mapping).includes(wanted));
    return index === -1 ? undefined : index;
}
/** Valores de la tarjeta nueva que ya están en otra (uno por valor). */
function findPrefixConflicts(config, mapping) {
    const conflicts = [];
    const seen = new Set();
    for (const value of mappingValues(mapping)) {
        if (seen.has(value)) {
            continue;
        }
        seen.add(value);
        const owner = findPrefixOwner(config, value);
        if (owner === undefined) {
            continue;
        }
        const existing = config.prefixMappings[owner];
        conflicts.push({
            value,
            owner,
            ownerName: existing.sourcePrefix || `#${owner + 1}`,
            environments: Object.entries(existing.environmentTargets ?? {})
                .filter(([, target]) => normalizePrefix(target) === value)
                .map(([environment]) => environment)
        });
    }
    return conflicts;
}
function withoutValue(mapping, value) {
    const environmentTargets = {};
    for (const [environment, target] of Object.entries(mapping.environmentTargets ?? {})) {
        if (normalizePrefix(target) !== value) {
            environmentTargets[environment] = target;
        }
    }
    const sourcePrefix = normalizePrefix(mapping.sourcePrefix) === value
        ? (Object.values(environmentTargets)[0] ?? '')
        : mapping.sourcePrefix;
    return { sourcePrefix, environmentTargets };
}
/**
 * Agrega la tarjeta nueva sin dejar ningún prefijo en dos tarjetas. Los valores
 * de `overwrite` se quitan de la tarjeta anterior (gana la nueva); los demás
 * repetidos se quitan de la nueva (gana la anterior). Una tarjeta anterior que
 * se queda sin valores desaparece.
 */
function applyPrefixMapping(config, mapping, overwrite) {
    const conflicts = findPrefixConflicts(config, mapping);
    let newMapping = mapping;
    let existing = [...(config.prefixMappings ?? [])];
    for (const conflict of conflicts) {
        if (overwrite.has(conflict.value)) {
            existing = existing.map((candidate, index) => index === conflict.owner ? withoutValue(candidate, conflict.value) : candidate);
        }
        else {
            newMapping = withoutValue(newMapping, conflict.value);
        }
    }
    const prefixMappings = existing.filter(candidate => Object.keys(candidate.environmentTargets).length > 0);
    if (Object.keys(newMapping.environmentTargets).length > 0) {
        prefixMappings.push(newMapping);
    }
    return { ...config, prefixMappings };
}
function addIgnoredPrefix(config, prefix) {
    const normalized = normalizePrefix(prefix);
    const current = Array.isArray(config.ignoredPrefixes) ? config.ignoredPrefixes : [];
    if (!normalized || current.some(existing => normalizePrefix(existing) === normalized)) {
        return { ...config, ignoredPrefixes: [...current] };
    }
    return { ...config, ignoredPrefixes: [...current, normalized] };
}
//# sourceMappingURL=prefixConfig.js.map