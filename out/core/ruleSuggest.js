"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.suggestRuleValues = suggestRuleValues;
const replacementEngine_1 = require("./replacementEngine");
const jclAnalyzer_1 = require("./jclAnalyzer");
const prefixConfig_1 = require("./prefixConfig");
const DATASET = /^[A-Za-z@#$][A-Za-z0-9@#$-]{0,7}(\.[A-Za-z@#$][A-Za-z0-9@#$-]{0,7})+$/;
/** Ambiente cuyo valor de prefijo es exactamente este (PAAA → PRODUCCION). */
function environmentOfKnownPrefix(config, prefix, environments) {
    const wanted = (0, prefixConfig_1.normalizePrefix)(prefix);
    for (const mapping of config.prefixMappings ?? []) {
        for (const environment of environments) {
            const value = Object.entries(mapping.environmentTargets ?? {})
                .find(([key]) => (0, prefixConfig_1.normalizePrefix)(key) === (0, prefixConfig_1.normalizePrefix)(environment))?.[1];
            if ((0, prefixConfig_1.normalizePrefix)(value) === wanted) {
                return environment;
            }
        }
    }
    return undefined;
}
/**
 * Para un prefijo nuevo: el ambiente cuyas reglas empiezan con la misma letra
 * (en tus reglas producción empieza con P, desarrollo con D...). Si dos
 * ambientes empatan, no se adivina.
 */
function environmentByFirstLetter(config, prefix, environments) {
    const letter = (0, prefixConfig_1.normalizePrefix)(prefix).charAt(0);
    const counts = environments.map(environment => {
        let count = 0;
        for (const mapping of config.prefixMappings ?? []) {
            const value = Object.entries(mapping.environmentTargets ?? {})
                .find(([key]) => (0, prefixConfig_1.normalizePrefix)(key) === (0, prefixConfig_1.normalizePrefix)(environment))?.[1];
            if ((0, prefixConfig_1.normalizePrefix)(value).charAt(0) === letter) {
                count++;
            }
        }
        return { environment, count };
    });
    const best = Math.max(0, ...counts.map(entry => entry.count));
    const winners = counts.filter(entry => entry.count === best);
    return best > 0 && winners.length === 1 ? winners[0].environment : undefined;
}
function guessEnvironment(config, prefix, environments) {
    return environmentOfKnownPrefix(config, prefix, environments) ?? environmentByFirstLetter(config, prefix, environments);
}
function suggestRuleValues(config, kind, name, environments) {
    const text = String(name ?? '').trim().toUpperCase();
    if (kind === 'prefix') {
        const prefix = (0, prefixConfig_1.extractPrefix)(text);
        if (!prefix || text.includes('.')) {
            return { values: {} };
        }
        const from = guessEnvironment(config, prefix, environments);
        if (!from) {
            return { values: {} };
        }
        const values = {};
        let basedOn;
        for (const environment of environments) {
            if (environment === from) {
                values[environment] = prefix;
                continue;
            }
            const suggestion = (0, prefixConfig_1.suggestPrefix)(config, prefix, from, environment);
            if (suggestion.basedOn) {
                values[environment] = suggestion.value;
                basedOn = basedOn ?? suggestion.basedOn;
            }
        }
        return { from, values, basedOn };
    }
    if (!DATASET.test(text) || text.length > 44) {
        return { values: {} };
    }
    const from = guessEnvironment(config, text.split('.')[0], environments);
    if (!from) {
        return { values: {} };
    }
    const engine = new replacementEngine_1.ReplacementEngine(config);
    const tokens = (0, jclAnalyzer_1.embeddedTokens)(config, from);
    const values = {};
    for (const environment of environments) {
        values[environment] = environment === from
            ? text
            : (0, jclAnalyzer_1.suggestDataset)(config, engine, tokens, text, from, environment);
    }
    return { from, values };
}
//# sourceMappingURL=ruleSuggest.js.map