import { JclEnvironmentsConfig } from './config.types';
import { ReplacementEngine } from './replacementEngine';
import { embeddedTokens, suggestDataset } from './jclAnalyzer';
import { extractPrefix, normalizePrefix, suggestPrefix } from './prefixConfig';

/**
 * Precarga de reglas en el panel: al escribir el nombre de una regla (un
 * dataset completo o un prefijo), sugiere el valor de cada ambiente cambiando
 * solo lo que depende del ambiente. El panel lo muestra como sugerencia y
 * nunca pisa lo que el usuario escribió.
 */

export interface RuleSuggestion {
    /** Ambiente al que pertenece lo escrito (si se pudo saber). */
    from?: string;
    values: Record<string, string>;
    basedOn?: string;
}

const DATASET = /^[A-Za-z@#$][A-Za-z0-9@#$-]{0,7}(\.[A-Za-z@#$][A-Za-z0-9@#$-]{0,7})+$/;

/** Ambiente cuyo valor de prefijo es exactamente este (PAAA → PRODUCCION). */
function environmentOfKnownPrefix(config: JclEnvironmentsConfig, prefix: string, environments: string[]): string | undefined {
    const wanted = normalizePrefix(prefix);

    for (const mapping of config.prefixMappings ?? []) {
        for (const environment of environments) {
            const value = Object.entries(mapping.environmentTargets ?? {})
                .find(([key]) => normalizePrefix(key) === normalizePrefix(environment))?.[1];

            if (normalizePrefix(value) === wanted) {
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
function environmentByFirstLetter(config: JclEnvironmentsConfig, prefix: string, environments: string[]): string | undefined {
    const letter = normalizePrefix(prefix).charAt(0);
    const counts = environments.map(environment => {
        let count = 0;

        for (const mapping of config.prefixMappings ?? []) {
            const value = Object.entries(mapping.environmentTargets ?? {})
                .find(([key]) => normalizePrefix(key) === normalizePrefix(environment))?.[1];

            if (normalizePrefix(value).charAt(0) === letter) {
                count++;
            }
        }

        return { environment, count };
    });

    const best = Math.max(0, ...counts.map(entry => entry.count));
    const winners = counts.filter(entry => entry.count === best);

    return best > 0 && winners.length === 1 ? winners[0].environment : undefined;
}

function guessEnvironment(config: JclEnvironmentsConfig, prefix: string, environments: string[]): string | undefined {
    return environmentOfKnownPrefix(config, prefix, environments) ?? environmentByFirstLetter(config, prefix, environments);
}

export function suggestRuleValues(
    config: JclEnvironmentsConfig,
    kind: 'prefix' | 'dataset',
    name: string,
    environments: string[]
): RuleSuggestion {
    const text = String(name ?? '').trim().toUpperCase();

    if (kind === 'prefix') {
        const prefix = extractPrefix(text);

        if (!prefix || text.includes('.')) {
            return { values: {} };
        }

        const from = guessEnvironment(config, prefix, environments);

        if (!from) {
            return { values: {} };
        }

        const values: Record<string, string> = {};
        let basedOn: string | undefined;

        for (const environment of environments) {
            if (environment === from) {
                values[environment] = prefix;
                continue;
            }

            const suggestion = suggestPrefix(config, prefix, from, environment);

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

    const engine = new ReplacementEngine(config);
    const tokens = embeddedTokens(config, from);
    const values: Record<string, string> = {};

    for (const environment of environments) {
        values[environment] = environment === from
            ? text
            : suggestDataset(config, engine, tokens, text, from, environment);
    }

    return { from, values };
}
