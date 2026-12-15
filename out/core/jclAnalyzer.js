"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.buildLibraryLine = buildLibraryLine;
exports.findLibraryBlocks = findLibraryBlocks;
exports.findOfferedLibraryBlocks = findOfferedLibraryBlocks;
exports.analyzeJcl = analyzeJcl;
exports.embeddedTokens = embeddedTokens;
exports.suggestDataset = suggestDataset;
exports.applyAnalysisChoices = applyAnalysisChoices;
const jclParser_1 = require("./jclParser");
const replacementEngine_1 = require("./replacementEngine");
const environmentDetector_1 = require("./environmentDetector");
const types_1 = require("./types");
const prefixConfig_1 = require("./prefixConfig");
const LIBRARY_NAMES = ['JOBLIB', 'STEPLIB'];
const LIBRARY_START_REGEX = /^\/\/(JOBLIB|STEPLIB)\s+DD\b/i;
const ANONYMOUS_DD_REGEX = /^\/\/\s+DD\b/i;
const DSN_IN_LINE_REGEX = /(?<![A-Za-z0-9_&])DSN\s*=\s*([A-Za-z0-9@#$.\-]+)/i;
/**
 * Misma forma que buildLibraryLine() de media/configWebView.js, para que lo que
 * se guarda desde el escáner aparezca en la pestaña Librerías del panel.
 */
function buildLibraryLine(name, dataset, isFirst) {
    const label = isFirst ? name.toUpperCase().padEnd(8) : ' '.repeat(8);
    return `//${label} DD  DSN=${dataset},DISP=SHR`;
}
/**
 * Bloques JOBLIB/STEPLIB que todavía no tienen plantilla. Recorre igual que el
 * motor: la línea con el nombre y las continuaciones "//   DD" que siguen.
 */
function findLibraryBlocks(config, text) {
    const configured = new Set(Object.keys(config.blockTemplates ?? {}).map(prefixConfig_1.normalizePrefix));
    const parsed = new jclParser_1.JclParser().parseText(text);
    const blocks = [];
    for (let i = 0; i < parsed.length; i++) {
        const line = parsed[i];
        const match = line.isMutable && line.type === types_1.JclLineType.DDStatement
            ? LIBRARY_START_REGEX.exec(line.rawText)
            : null;
        if (!match || configured.has((0, prefixConfig_1.normalizePrefix)(match[1]))) {
            continue;
        }
        let end = i;
        while (end + 1 < parsed.length &&
            parsed[end + 1].isMutable &&
            parsed[end + 1].type === types_1.JclLineType.DDStatement &&
            ANONYMOUS_DD_REGEX.test(parsed[end + 1].rawText)) {
            end++;
        }
        const rawLines = parsed.slice(i, end + 1).map(candidate => candidate.rawText);
        const datasets = rawLines.map(raw => DSN_IN_LINE_REGEX.exec(raw)?.[1]);
        blocks.push({
            name: match[1].toUpperCase(),
            startLine: i,
            endLine: end,
            nameStart: 2,
            nameEnd: 2 + match[1].length,
            rawLines,
            datasets: datasets.filter((dataset) => Boolean(dataset)),
            simple: datasets.every(Boolean) && rawLines.every(raw => !raw.trimEnd().endsWith(','))
        });
        i = end;
    }
    return blocks;
}
/** Bloques que el escáner ofrecería como librería (para subrayarlos en el editor). */
function findOfferedLibraryBlocks(config, text) {
    return offerableLibraries(findLibraryBlocks(config, text), []).flat();
}
/**
 * Los bloques que el escáner ofrece como librería: simples y, si el nombre se
 * repite (un STEPLIB por paso), con el mismo contenido en todos. La plantilla
 * se aplica por nombre, así que un STEPLIB distinto en cada paso quedaría
 * pisado por uno solo.
 */
function offerableLibraries(blocks, notes) {
    const groups = new Map();
    for (const block of blocks) {
        groups.set(block.name, [...(groups.get(block.name) ?? []), block]);
    }
    const offered = [];
    for (const [name, group] of groups) {
        const first = group[0].datasets.map(prefixConfig_1.normalizePrefix).join('|');
        if (!group.every(block => block.simple)) {
            notes.push(`El ${name} tiene líneas que siguen en la línea de abajo o sin DSN=: configúralo a mano en la pestaña Bloques.`);
            continue;
        }
        if (!group.every(block => block.datasets.map(prefixConfig_1.normalizePrefix).join('|') === first)) {
            notes.push(`El ${name} aparece en ${group.length} pasos con librerías distintas. Una plantilla se aplica a todos ` +
                'los que tienen ese nombre, así que no se ofrece como un solo bloque: sus datasets quedan como prefijos.');
            continue;
        }
        offered.push(group);
    }
    return offered;
}
/**
 * Parámetros que suelen cambiar entre ambientes. Solo se proponen (sin marcar):
 * el escáner no puede saber si en tu instalación cambian o no.
 */
// MSGCLASS no va: es la clase de salida de los mensajes y no cambia de un
// ambiente a otro (lo confirmó el usuario).
const CANDIDATE_PARAMETERS = ['CLASS', 'SYSTEM', 'PLAN', 'QUALIFIER', 'OWNER', 'SYSAFF'];
/** Valores más cortos (A, D) aparecerían por casualidad como calificador. */
const MIN_EMBEDDED_TOKEN = 3;
const DEFAULT_ENVIRONMENTS = ['DESARROLLO', 'TEST', 'PRODUCCION'];
function escapeRegExp(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
function addLine(lines, line) {
    if (!lines.includes(line)) {
        lines.push(line);
    }
}
function valueForEnvironment(record, environment) {
    const wanted = (0, prefixConfig_1.normalizePrefix)(environment);
    for (const [key, value] of Object.entries(record ?? {})) {
        if ((0, prefixConfig_1.normalizePrefix)(key) === wanted) {
            return value;
        }
    }
    return undefined;
}
/** Las mismas líneas donde el motor aplica parameterRules. */
function parameterLines(parsed) {
    return parsed.filter(line => (line.type === types_1.JclLineType.InlineData && line.inlineDataDd === 'SYSTSIN') ||
        (line.isMutable &&
            line.type !== types_1.JclLineType.Comment &&
            line.type !== types_1.JclLineType.Blank &&
            line.type !== types_1.JclLineType.InlineData &&
            line.type !== types_1.JclLineType.InlineDataEnd &&
            line.type !== types_1.JclLineType.InlineDataStart));
}
function analyzeJcl(config, text, environment) {
    const known = new environmentDetector_1.EnvironmentDetector(config).getKnownEnvironments();
    const environments = known.length > 0 ? known : DEFAULT_ENVIRONMENTS;
    const others = environments.filter(candidate => (0, prefixConfig_1.normalizePrefix)(candidate) !== (0, prefixConfig_1.normalizePrefix)(environment));
    const engine = new replacementEngine_1.ReplacementEngine(config);
    const notes = [];
    // ------------------------------------------------- librerías (JOBLIB/STEPLIB)
    // Van primero: sus datasets se cambian como bloque y no deben salir
    // también como prefijos o datasets sueltos.
    const libraryGroups = offerableLibraries(findLibraryBlocks(config, text), notes);
    const insideLibrary = new Set();
    for (const group of libraryGroups) {
        for (const block of group) {
            for (let line = block.startLine; line <= block.endLine; line++) {
                insideLibrary.add(line);
            }
        }
    }
    const tokens = embeddedTokens(config, environment);
    const libraries = libraryGroups.map(group => {
        const block = group[0];
        const values = { [environment]: block.datasets };
        for (const other of others) {
            values[other] = block.datasets.map(dataset => suggestDataset(config, engine, tokens, dataset, environment, other));
        }
        const lines = [];
        group.forEach(each => {
            for (let line = each.startLine; line <= each.endLine; line++) {
                lines.push(line + 1);
            }
        });
        return { name: block.name, lines, rawLines: block.rawLines, values: orderByEnvironment(values, environments) };
    });
    const occurrences = engine.findDatasets(text).filter(occurrence => !insideLibrary.has(occurrence.line));
    // ------------------------------------------------------------ prefijos
    const prefixes = new Map();
    const configuredPrefixes = new Set();
    for (const occurrence of occurrences) {
        const prefix = (0, prefixConfig_1.normalizePrefix)(occurrence.dataset.split('.')[0]);
        if (occurrence.kind === 'prefix') {
            configuredPrefixes.add(prefix);
            continue;
        }
        if (occurrence.kind !== 'unknown') {
            continue;
        }
        let finding = prefixes.get(prefix);
        if (!finding) {
            const values = { [environment]: prefix };
            let basedOn;
            for (const other of others) {
                const suggestion = (0, prefixConfig_1.suggestPrefix)(config, prefix, environment, other);
                values[other] = suggestion.value;
                basedOn = basedOn ?? suggestion.basedOn;
            }
            finding = {
                prefix,
                lines: [],
                values: orderByEnvironment(values, environments),
                basedOn,
                suggestedAction: basedOn ? 'add' : 'ignore'
            };
            prefixes.set(prefix, finding);
        }
        addLine(finding.lines, occurrence.line + 1);
    }
    // ------------------------------------------- datasets que cambian por dentro
    const embedded = new Map();
    for (const occurrence of occurrences) {
        if (occurrence.kind === 'complete' || occurrence.kind === 'other') {
            continue;
        }
        const qualifiers = occurrence.dataset.split('.');
        const index = qualifiers.findIndex((qualifier, position) => position > 0 && tokens.has((0, prefixConfig_1.normalizePrefix)(qualifier)));
        if (index === -1) {
            continue;
        }
        const key = (0, prefixConfig_1.normalizePrefix)(occurrence.dataset);
        let finding = embedded.get(key);
        if (!finding) {
            const token = (0, prefixConfig_1.normalizePrefix)(qualifiers[index]);
            const rule = tokens.get(token);
            const values = { [environment]: occurrence.dataset };
            for (const other of others) {
                const replacement = valueForEnvironment(rule.values, other);
                if (!replacement) {
                    continue;
                }
                const withPrefix = convertDataset(engine, occurrence.dataset, other).split('.');
                withPrefix[index] = replacement;
                values[other] = withPrefix.join('.');
            }
            finding = {
                dataset: occurrence.dataset,
                lines: [],
                token,
                source: rule.source,
                values: orderByEnvironment(values, environments)
            };
            embedded.set(key, finding);
        }
        addLine(finding.lines, occurrence.line + 1);
    }
    // ------------------------------------------------------------ parámetros
    const rules = new Map((config.parameterRules ?? [])
        .filter(rule => rule?.parameter)
        .map(rule => [(0, prefixConfig_1.normalizePrefix)(rule.parameter), rule]));
    const names = new Set([...rules.keys(), ...CANDIDATE_PARAMETERS]);
    names.delete('DSN');
    const parameters = new Map();
    const lines = parameterLines(new jclParser_1.JclParser().parseText(text));
    for (const name of names) {
        const regex = new RegExp(`(?<![A-Za-z0-9_&])${escapeRegExp(name)}\\s*(?:=|\\()\\s*([^,\\s)]+)`, 'gi');
        const rule = rules.get(name);
        for (const line of lines) {
            for (const match of line.rawText.matchAll(regex)) {
                const value = match[1];
                const status = !rule
                    ? 'unconfigured'
                    : Object.values(rule.values ?? {}).some(known => (0, prefixConfig_1.normalizePrefix)(known) === (0, prefixConfig_1.normalizePrefix)(value))
                        ? 'configured'
                        : 'unknownValue';
                const key = `${name}=${(0, prefixConfig_1.normalizePrefix)(value)}`;
                let finding = parameters.get(key);
                if (!finding) {
                    finding = { parameter: rule?.parameter ?? name, value, lines: [], status };
                    parameters.set(key, finding);
                }
                addLine(finding.lines, line.lineNumber + 1);
            }
        }
    }
    return {
        environment,
        environments,
        libraries,
        notes,
        unknownPrefixes: [...prefixes.values()].sort((a, b) => a.prefix.localeCompare(b.prefix)),
        embeddedDatasets: [...embedded.values()].sort((a, b) => a.dataset.localeCompare(b.dataset)),
        parameters: [...parameters.values()].sort((a, b) => a.parameter.localeCompare(b.parameter) || a.value.localeCompare(b.value)),
        configuredPrefixes: [...configuredPrefixes].sort()
    };
}
/**
 * Valores de parameterRules del ambiente actual que pueden aparecer como
 * calificador de un dataset (DB2P en DB2.DB2P.RUNLIB.LOAD).
 */
function embeddedTokens(config, environment) {
    const tokens = new Map();
    for (const rule of config.parameterRules ?? []) {
        const current = (0, prefixConfig_1.normalizePrefix)(valueForEnvironment(rule?.values, environment));
        if (current.length >= MIN_EMBEDDED_TOKEN && !tokens.has(current)) {
            tokens.set(current, { source: rule.parameter, values: rule.values });
        }
    }
    return tokens;
}
/**
 * Cómo se llamaría un dataset en otro ambiente, para sugerirlo: el prefijo
 * según las reglas (o según el patrón, si el prefijo todavía no tiene regla) y
 * los calificadores que son valores de ambiente (DB2P → DB2D).
 */
function suggestDataset(config, engine, tokens, dataset, fromEnvironment, toEnvironment) {
    let converted = convertDataset(engine, dataset, toEnvironment);
    if (converted === dataset) {
        const prefix = dataset.split('.')[0];
        const suggestion = (0, prefixConfig_1.suggestPrefix)(config, prefix, fromEnvironment, toEnvironment);
        if (suggestion.basedOn) {
            converted = suggestion.value + dataset.slice(prefix.length);
        }
    }
    return converted
        .split('.')
        .map((qualifier, position) => {
        const token = position > 0 ? tokens.get((0, prefixConfig_1.normalizePrefix)(qualifier)) : undefined;
        return token ? valueForEnvironment(token.values, toEnvironment) ?? qualifier : qualifier;
    })
        .join('.');
}
/** Dataset con el prefijo ya convertido por las reglas actuales. */
function convertDataset(engine, dataset, environment) {
    const result = engine.applyEnvironmentToText(`//X DD DSN=${dataset}`, environment);
    return result.text.slice('//X DD DSN='.length);
}
function orderByEnvironment(values, environments) {
    const ordered = {};
    for (const environment of environments) {
        if (values[environment] !== undefined) {
            ordered[environment] = values[environment];
        }
    }
    return ordered;
}
function cleanValues(values, transform) {
    const cleaned = {};
    for (const [environment, value] of Object.entries(values ?? {})) {
        const result = transform(String(value ?? '').trim());
        if (result) {
            cleaned[environment] = result;
        }
    }
    return cleaned;
}
/**
 * Guarda de una vez lo elegido en el panel. Por cada prefijo nuevo que repite
 * un valor de otra tarjeta llama a `decide`: true sobrescribe, false deja la
 * anterior y undefined cancela todo (devuelve undefined y no cambia nada).
 */
async function applyAnalysisChoices(config, choices, decide) {
    let result = { ...config };
    for (const choice of choices.prefixes ?? []) {
        const prefix = (0, prefixConfig_1.extractPrefix)(choice.prefix);
        if (!prefix) {
            continue;
        }
        if (choice.action === 'ignore') {
            result = (0, prefixConfig_1.addIgnoredPrefix)(result, prefix);
            continue;
        }
        const environmentTargets = cleanValues(choice.values, value => (value.includes('.') ? undefined : (0, prefixConfig_1.extractPrefix)(value)));
        if (Object.keys(environmentTargets).length === 0) {
            continue;
        }
        const mapping = { sourcePrefix: prefix, environmentTargets };
        const overwrite = new Set();
        for (const conflict of (0, prefixConfig_1.findPrefixConflicts)(result, mapping)) {
            const answer = await decide(conflict, mapping);
            if (answer === undefined) {
                return undefined;
            }
            if (answer) {
                overwrite.add(conflict.value);
            }
        }
        result = (0, prefixConfig_1.applyPrefixMapping)(result, mapping, overwrite);
    }
    for (const choice of choices.embeddedDatasets ?? []) {
        const environments = cleanValues(choice.values, value => value.toUpperCase() || undefined);
        if (Object.keys(environments).length > 1) {
            result = {
                ...result,
                completeDatasetRules: [...(result.completeDatasetRules ?? []), { name: choice.dataset, environments }]
            };
        }
    }
    for (const choice of choices.libraries ?? []) {
        const name = (0, prefixConfig_1.normalizePrefix)(choice.name);
        if (!LIBRARY_NAMES.includes(name)) {
            continue;
        }
        const original = choice.rawLines
            .map(raw => DSN_IN_LINE_REGEX.exec(raw)?.[1] ?? '')
            .map(prefixConfig_1.normalizePrefix);
        const templates = {};
        for (const [environment, list] of Object.entries(choice.values ?? {})) {
            const datasets = (list ?? []).map(dataset => String(dataset).trim().toUpperCase()).filter(Boolean);
            if (datasets.length === 0) {
                continue;
            }
            // El ambiente del JCL, sin cambios, se guarda con sus líneas tal
            // cual: así la detección lo reconoce y volver a él no reformatea nada.
            const unchanged = (0, prefixConfig_1.normalizePrefix)(environment) === (0, prefixConfig_1.normalizePrefix)(choice.environment) &&
                datasets.join('|') === original.join('|');
            templates[environment] = unchanged
                ? [...choice.rawLines]
                : datasets.map((dataset, index) => buildLibraryLine(name, dataset, index === 0));
        }
        if (Object.keys(templates).length > 0) {
            result = { ...result, blockTemplates: { ...(result.blockTemplates ?? {}), [name]: templates } };
        }
    }
    for (const choice of choices.parameters ?? []) {
        const name = (0, prefixConfig_1.normalizePrefix)(choice.parameter);
        const exists = (result.parameterRules ?? []).some(rule => (0, prefixConfig_1.normalizePrefix)(rule.parameter) === name);
        const values = cleanValues(choice.values, value => value || undefined);
        if (!exists && name && Object.keys(values).length > 0) {
            result = {
                ...result,
                parameterRules: [...(result.parameterRules ?? []), { parameter: choice.parameter, values }]
            };
        }
    }
    return result;
}
//# sourceMappingURL=jclAnalyzer.js.map