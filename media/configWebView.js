const vscode = acquireVsCodeApi();

let state = {
    environments: [],
    prefixMappings: [],
    completeDatasetRules: [],
    parameterRules: [],
    libraries: [],
    blockTemplates: [],
    ignoredPrefixes: []
};

/**
 * true si la config no se pudo leer: guardar escribiria una config vacia
 * encima del archivo y borraria todas las reglas.
 */
let loadFailed = false;

/**
 * Formato con el que se generan las lineas de una libreria:
 *
 *   //JOBLIB   DD  DSN=PROD.BATCH.LOADLIB,DISP=SHR
 *   //         DD  DSN=DB2.AAAA,DISP=SHR
 *
 * El DDNAME ocupa las columnas 3-10, DD la 12-13 y los operandos arrancan en la
 * 16. Las continuaciones van sin nombre, que es como el parser reconoce que
 * siguen perteneciendo al mismo bloque.
 */
const LIBRARY_DISP = 'DISP=SHR';
const LIBRARY_LINE_REGEX = /^\/\/(\S*)\s+DD\s+DSN=([A-Za-z0-9@#$.\-]+),DISP=SHR\s*$/i;

function buildLibraryLine(ddName, dataset, isFirst) {
    const label = isFirst
        ? String(ddName).toUpperCase().padEnd(8)
        : ' '.repeat(8);

    return `//${label} DD  DSN=${dataset},${LIBRARY_DISP}`;
}

/**
 * Devuelve los datasets si el bloque entero calza con el formato de arriba, o
 * null si tiene cualquier otra cosa (otro DISP, parametros extra, comentarios).
 * Un bloque que no calza se sigue editando como bloque literal.
 */
function parseLibraryDatasets(ddName, lines) {
    if (!Array.isArray(lines) || lines.length === 0) {
        return null;
    }

    const datasets = [];

    for (let index = 0; index < lines.length; index++) {
        const match = LIBRARY_LINE_REGEX.exec(String(lines[index]));

        if (!match) {
            return null;
        }

        const label = match[1].toUpperCase();
        const expected = index === 0 ? String(ddName).toUpperCase() : '';

        if (label !== expected) {
            return null;
        }

        datasets.push(match[2]);
    }

    return datasets;
}

/**
 * Parte los bloques guardados en dos vistas: las que se pueden mostrar como
 * lista de datasets (pestana Librerias) y el resto (pestana Bloques). En el
 * JSON siguen siendo lo mismo, un unico blockTemplates.
 */
function splitBlockTemplates(blockTemplates) {
    const libraries = [];
    const blocks = [];

    Object.entries(blockTemplates || {}).forEach(([name, templates]) => {
        const byEnvironment = templates || {};
        const datasets = {};
        let isLibrary = Object.keys(byEnvironment).length > 0;

        Object.entries(byEnvironment).forEach(([environment, lines]) => {
            const parsed = isLibrary ? parseLibraryDatasets(name, lines) : null;

            if (parsed) {
                datasets[environment] = parsed;
            } else {
                isLibrary = false;
            }
        });

        if (isLibrary) {
            libraries.push({ name, datasets });
        } else {
            blocks.push({ name, templates: byEnvironment });
        }
    });

    return { libraries, blocks };
}

/**
 * Todas las secciones de reglas se renderizan igual: una tarjeta con un campo
 * de cabecera y un campo por ambiente. Describirlas como datos evita repetir
 * una funcion de render casi identica por seccion.
 *
 * Los nombres de clase (prefix-source, prefix-target, ...) los lee collectState(),
 * asi que no se pueden cambiar sin actualizar tambien esa funcion.
 */
const SECTIONS = [
    {
        key: 'prefixMappings',
        listId: 'prefix-list',
        addId: 'add-prefix',
        create: () => ({ sourcePrefix: '', targets: {} }),
        headerClass: 'prefix-source',
        headerLabel: 'Grupo',
        headerPlaceholder: 'PROD',
        headerValue: item => item.sourcePrefix,
        fieldClass: 'prefix-target',
        fieldPlaceholder: 'DESA',
        fieldValue: (item, env) => item.targets[env] || '',
        multiline: false,
        layout: 'columns',
        empty:
            'Todavía no hay prefijos. Agrega uno para que <code>DSN=PROD.BATCH.LOADLIB</code> ' +
            'se convierta en <code>DSN=DESA.BATCH.LOADLIB</code> al cambiar de ambiente.'
    },
    {
        key: 'completeDatasetRules',
        // Nombres de dataset de hasta 44 caracteres: columnas anchas.
        wide: true,
        listId: 'complete-list',
        addId: 'add-complete',
        create: () => ({ name: '', environments: {} }),
        headerClass: 'complete-name',
        headerLabel: 'Nombre de la regla',
        headerPlaceholder: 'Datasets de NW',
        headerValue: item => item.name,
        fieldClass: 'complete-value',
        fieldPlaceholder: 'PXXX.NW.EJEMPLO',
        fieldValue: (item, env) => item.environments[env] || '',
        multiline: false,
        layout: 'columns',
        empty:
            'Todavía no hay datasets completos. Úsalos cuando el nombre cambia entero entre ' +
            'ambientes, por ejemplo <code>PXXX.NW.EJEMPLO</code> contra <code>DXXX.WWW.NW.EJEMPLO</code>.'
    },
    {
        key: 'parameterRules',
        listId: 'parameter-list',
        addId: 'add-parameter',
        create: () => ({ parameter: '', values: {} }),
        headerClass: 'parameter-name',
        headerLabel: 'Parámetro',
        headerPlaceholder: 'CLASS',
        headerValue: item => item.parameter,
        fieldClass: 'parameter-value',
        fieldPlaceholder: 'A',
        fieldValue: (item, env) => item.values[env] || '',
        multiline: false,
        layout: 'columns',
        empty:
            'Todavía no hay parámetros. Sirven para valores que no son datasets, ' +
            'como <code>CLASS=A</code> en producción y <code>CLASS=D</code> en desarrollo.'
    },
    {
        key: 'libraries',
        // Nombres de dataset de hasta 44 caracteres: columnas anchas.
        wide: true,
        listId: 'library-list',
        addId: 'add-library',
        create: () => ({ name: '', datasets: {} }),
        headerClass: 'library-name',
        headerLabel: 'Nombre del DD',
        headerPlaceholder: 'JOBLIB',
        headerValue: item => item.name,
        fieldClass: 'library-datasets',
        fieldPlaceholder: 'PROD.BATCH.LOADLIB\nDB2.AAAA.LOADLIB',
        fieldValue: (item, env) => {
            const datasets = item.datasets[env] || [];
            return Array.isArray(datasets) ? datasets.join('\n') : '';
        },
        multiline: true,
        layout: 'columns',
        empty:
            'Todavía no hay librerías. Agrega una para definir qué datasets usa cada ambiente ' +
            'en su <code>JOBLIB</code> o <code>STEPLIB</code>: escribes solo los nombres, ' +
            'uno por línea, y las líneas <code>DD</code> se arman solas.'
    },
    {
        key: 'blockTemplates',
        listId: 'block-list',
        addId: 'add-block',
        create: () => ({ name: '', templates: {} }),
        headerClass: 'block-name',
        headerLabel: 'Nombre del bloque',
        headerPlaceholder: 'JOBLIB',
        headerValue: item => item.name,
        fieldClass: 'block-template',
        fieldPlaceholder: '//JOBLIB   DD  DSN=PROD.BATCH.LOADLIB,DISP=SHR',
        fieldValue: (item, env) => {
            const lines = item.templates[env] || [];
            return Array.isArray(lines) ? lines.join('\n') : '';
        },
        multiline: true,
        // Las lineas de JCL son largas (72 columnas): un ambiente debajo del otro.
        layout: 'stacked',
        empty:
            'Todavía no hay bloques escritos a mano. Para un <code>JOBLIB</code> o ' +
            '<code>STEPLIB</code> normal usa la pestaña <strong>Librerías</strong>; esta sección ' +
            'es para bloques con algo distinto, como un <code>DISP</code> que no es ' +
            '<code>SHR</code>.'
    }
];

/**
 * Debajo de esta cantidad de reglas el buscador estorba mas de lo que ayuda.
 */
const SEARCH_THRESHOLD = 5;

/** Boton "Eliminar" esperando el segundo clic de confirmacion. */
let pendingRemoval = null;

function init() {
    bindTabs();
    bindSections();

    document.getElementById('environments').addEventListener('change', onEnvironmentsChanged);
    document.getElementById('save').addEventListener('click', onSave);
    document.getElementById('reload').addEventListener('click', onReload);

    document.getElementById('duplicate-overwrite').addEventListener('click', () => onDuplicateChoice(true));
    document.getElementById('duplicate-keep').addEventListener('click', () => onDuplicateChoice(false));
    document.getElementById('duplicate-cancel').addEventListener('click', onDuplicateCancel);

    // Un clic fuera o Escape cancelan una eliminacion pendiente.
    document.addEventListener('click', event => {
        if (!event.target.closest('button.remove')) {
            resetPendingRemoval();
        }
    });

    document.addEventListener('keydown', event => {
        if (event.key === 'Escape') {
            resetPendingRemoval();
            onDuplicateCancel();
        }
    });

    window.addEventListener('message', onMessage);
    bindTester();

    vscode.postMessage({ type: 'ready' });
}

/**
 * Tabs con el patron ARIA completo: roving tabindex (solo la activa es
 * tabulable) mas navegacion por flechas, Home y End.
 */
function bindTabs() {
    const tabs = Array.from(document.querySelectorAll('.tab'));

    const activate = (tab, focus) => {
        tabs.forEach(candidate => {
            const selected = candidate === tab;
            candidate.setAttribute('aria-selected', String(selected));
            candidate.tabIndex = selected ? 0 : -1;
        });

        document.querySelectorAll('.tab-content').forEach(section => {
            section.classList.toggle('active', section.id === `tab-${tab.dataset.tab}`);
        });

        // El titulo de la pagina es la seccion abierta (sin el contador).
        const label = tab.querySelector && tab.querySelector('.tab-label');
        document.getElementById('section-title').textContent = label ? label.textContent : tab.textContent;

        if (focus) {
            tab.focus();
        }
    };

    tabs.forEach(tab => {
        tab.addEventListener('click', () => activate(tab, false));

        // El menu es vertical: arriba/abajo; izquierda/derecha siguen andando.
        tab.addEventListener('keydown', event => {
            const index = tabs.indexOf(tab);
            let next;

            if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
                next = tabs[(index + 1) % tabs.length];
            } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
                next = tabs[(index - 1 + tabs.length) % tabs.length];
            } else if (event.key === 'Home') {
                next = tabs[0];
            } else if (event.key === 'End') {
                next = tabs[tabs.length - 1];
            } else {
                return;
            }

            event.preventDefault();
            activate(next, true);
        });
    });
}

function bindSections() {
    SECTIONS.forEach(section => {
        document.getElementById(section.addId).addEventListener('click', () => {
            state = collectState();
            state[section.key].push(section.create());

            // La regla nueva esta vacia: con un filtro puesto nacería escondida.
            document.getElementById(searchId(section)).value = '';

            renderAll();
        });

        document.getElementById(section.listId).addEventListener('click', event => {
            handleRemove(event, section.key);
        });

        // Al escribir: se vuelven a marcar las diferencias de la fila y se valida.
        document.getElementById(section.listId).addEventListener('input', event => {
            const card = event.target.closest && event.target.closest('.card');
            const classes = event.target.classList;

            // Escribir el nombre precarga los ambientes; editar un ambiente lo
            // hace del usuario y la precarga ya no lo toca.
            if (card && classes && classes.contains(section.headerClass) && SUGGEST_KINDS[section.key]) {
                scheduleSuggest(card, section);
            } else if (event.target.dataset && event.target.dataset.suggested) {
                delete event.target.dataset.suggested;
            }

            if (card) {
                refreshRowDiffs(card);
            }

            scheduleValidation();
            scheduleTry();
        });

        // El espejo de diferencias sigue al campo si este se desplaza.
        document.getElementById(section.listId).addEventListener('scroll', event => {
            const mirror = event.target.parentElement && event.target.parentElement.querySelector('.mirror');

            if (mirror) {
                mirror.scrollLeft = event.target.scrollLeft;
                mirror.scrollTop = event.target.scrollTop;
            }
        }, true);

        document.getElementById(searchId(section)).addEventListener('input', () => {
            applyFilter(section);
        });
    });
}

/**
 * Eliminar es destructivo y no hay undo, asi que pide un segundo clic.
 * No se usa confirm(): los dialogos nativos bloquean el webview.
 */
function handleRemove(event, stateKey) {
    const button = event.target.closest('button.remove');

    if (!button) {
        return;
    }

    const index = Number(button.dataset.index);

    if (Number.isNaN(index)) {
        return;
    }

    if (button.dataset.confirming !== 'true') {
        resetPendingRemoval();
        button.dataset.confirming = 'true';
        button.textContent = '¿Confirmar?';
        pendingRemoval = button;
        return;
    }

    pendingRemoval = null;
    state = collectState();
    state[stateKey].splice(index, 1);
    renderAll();
    setStatus('Regla eliminada. Guarda para aplicar el cambio.');
}

function resetPendingRemoval() {
    if (!pendingRemoval) {
        return;
    }

    pendingRemoval.dataset.confirming = 'false';
    pendingRemoval.textContent = 'Eliminar';
    pendingRemoval = null;
}

function onEnvironmentsChanged() {
    state = collectState();
    state.environments = parseEnvironments(document.getElementById('environments').value);
    renderAll();
}

function onSave() {
    if (loadFailed) {
        setStatus('No se puede guardar: la configuración no se pudo leer. Corrige el JSON y pulsa Recargar.', true);
        return;
    }

    // Los errores de formato bloquean el guardado; los prefijos repetidos no,
    // porque el aviso de repetidos los resuelve al guardar.
    const errors = validateSections(readRowsFromDom(), parseEnvironments(document.getElementById('environments').value));
    applyValidation(errors);

    const blocking = errors.filter(error => error.kind !== 'duplicate-prefix');

    if (blocking.length > 0) {
        setStatus(`No se guardó: corrige ${blocking.length === 1 ? 'el error marcado' : `los ${blocking.length} errores marcados`}.`, true);
        return;
    }

    state = collectState();
    saveResolvingDuplicates();
}

// ------------------------------------------------------------- validacion

const PREFIX_FORMAT = /^[A-Za-z@#$][A-Za-z0-9@#$-]{0,7}$/;
const DD_NAME_FORMAT = /^[A-Za-z@#$][A-Za-z0-9@#$]{0,7}$/;
const DATASET_FORMAT = /^[A-Za-z@#$][A-Za-z0-9@#$-]{0,7}(\.[A-Za-z@#$][A-Za-z0-9@#$-]{0,7})*$/;
const JCL_LAST_COLUMN = 71;

/** Errores encontrados la ultima vez, para los contadores del menu. */
let currentErrors = [];

/** Filas de cada seccion tal como estan dibujadas: { name, values: { ambiente: texto } }. */
function readRowsFromDom() {
    const rows = {};

    SECTIONS.forEach(section => {
        rows[section.key] = Array.from(document.querySelectorAll(`#${section.listId} .card`)).map(card => {
            const values = {};

            card.querySelectorAll(`.${section.fieldClass}`).forEach(control => {
                values[control.dataset.env] = control.value;
            });

            const header = card.querySelector(`.${section.headerClass}`);
            return { name: header ? header.value : '', values };
        });
    });

    return rows;
}

/** Las mismas filas, pero desde el estado (al dibujar). */
function readRowsFromState() {
    const rows = {};

    SECTIONS.forEach(section => {
        rows[section.key] = state[section.key].map(item => {
            const values = {};

            state.environments.forEach(environment => {
                values[environment] = section.fieldValue(item, environment);
            });

            return { name: section.headerValue(item) || '', values };
        });
    });

    return rows;
}

/**
 * Revisa las reglas y devuelve un error por campo con problema:
 * { section, index, env (o null si es el nombre), kind, message }.
 * Es pura (no toca el DOM) para poder probarla.
 */
function validateSections(rows, environments) {
    const errors = [];
    const add = (section, index, env, kind, message) => errors.push({ section, index, env, kind, message });
    const clean = value => String(value == null ? '' : value).trim();

    // Prefijos: formato y repetidos entre filas.
    const owners = new Map();

    (rows.prefixMappings || []).forEach((row, index) => {
        const fields = [[null, row.name]].concat(environments.map(env => [env, row.values[env]]));

        fields.forEach(([env, raw]) => {
            const value = clean(raw);

            if (!value) {
                return;
            }

            if (!PREFIX_FORMAT.test(value)) {
                add('prefixMappings', index, env, 'format', 'hasta 8 caracteres, empieza con letra');
                return;
            }

            const key = roleKey(value);

            if (!owners.has(key)) {
                owners.set(key, []);
            }

            owners.get(key).push({ index, env, label: clean(row.name) || `#${index + 1}` });
        });
    });

    owners.forEach(places => {
        const indexes = new Set(places.map(place => place.index));

        if (indexes.size < 2) {
            return;
        }

        places.forEach(place => {
            const others = places.filter(other => other.index !== place.index).map(other => other.label);
            add('prefixMappings', place.index, place.env, 'duplicate-prefix', `también en la fila ${[...new Set(others)].join(', ')}`);
        });
    });

    // Datasets completos: formato, largo y repetidos.
    const datasets = new Map();

    (rows.completeDatasetRules || []).forEach((row, index) => {
        environments.forEach(env => {
            const value = clean(row.values[env]);

            if (!value) {
                return;
            }

            if (value.length > 44 || !DATASET_FORMAT.test(value)) {
                add('completeDatasetRules', index, env, 'format',
                    value.length > 44 ? 'más de 44 caracteres' : 'no es un nombre de dataset válido');
                return;
            }

            const key = roleKey(value);
            const previous = datasets.get(key);

            if (previous && previous.index !== index) {
                add('completeDatasetRules', index, env, 'duplicate', `también en la regla ${previous.label}`);
            } else if (!previous) {
                datasets.set(key, { index, label: clean(row.name) || `#${index + 1}` });
            }
        });
    });

    // Librerias: nombre del DD, datasets y que la linea DD entre en la columna 71.
    (rows.libraries || []).forEach((row, index) => {
        const name = clean(row.name);

        if (name && !DD_NAME_FORMAT.test(name)) {
            add('libraries', index, null, 'format', 'hasta 8 caracteres, empieza con letra');
        }

        environments.forEach(env => {
            const lines = clean(row.values[env]).split('\n').map(clean).filter(Boolean);
            const problems = [];

            lines.forEach((dataset, position) => {
                if (dataset.length > 44 || !DATASET_FORMAT.test(dataset)) {
                    problems.push(`${dataset} no es un dataset válido`);
                } else if (buildLibraryLine(name || 'X', dataset, position === 0).length > JCL_LAST_COLUMN) {
                    problems.push(`la línea de ${dataset} pasa de la columna ${JCL_LAST_COLUMN}`);
                }
            });

            if (problems.length > 0) {
                add('libraries', index, env, 'format', problems.join('; '));
            }
        });
    });

    // Bloques: ninguna linea puede pasar de la columna 71.
    (rows.blockTemplates || []).forEach((row, index) => {
        environments.forEach(env => {
            const long = String(row.values[env] || '').split('\n')
                .map((line, position) => ({ line: line.replace(/\s+$/, ''), position }))
                .filter(entry => entry.line.length > JCL_LAST_COLUMN)
                .map(entry => entry.position + 1);

            if (long.length > 0) {
                add('blockTemplates', index, env, 'format',
                    `${long.length === 1 ? 'la línea' : 'las líneas'} ${long.join(', ')} pasa${long.length === 1 ? '' : 'n'} de la columna ${JCL_LAST_COLUMN}`);
            }
        });
    });

    return errors;
}

function fieldIdFor(error) {
    const section = SECTIONS.find(candidate => candidate.key === error.section);
    const envIndex = state.environments.indexOf(error.env);

    return error.env === null
        ? `${section.listId}-${error.index}-name`
        : `${section.listId}-${error.index}-env${envIndex}`;
}

/** Marca cada campo con problema y escribe el motivo debajo, en la misma fila. */
function applyValidation(errors) {
    currentErrors = errors;

    document.querySelectorAll('.field-error').forEach(note => note.remove());
    document.querySelectorAll('[aria-invalid="true"]').forEach(control => {
        control.removeAttribute('aria-invalid');
        control.removeAttribute('aria-describedby');
    });

    const byField = new Map();

    errors.forEach(error => {
        const id = fieldIdFor(error);
        byField.set(id, (byField.get(id) || []).concat(error.message));
    });

    byField.forEach((messages, id) => {
        const control = document.getElementById(id);
        const cell = control && control.closest ? control.closest('.cell') : null;

        if (!cell) {
            return;
        }

        const note = document.createElement('div');
        note.className = 'field-error';
        note.id = `${id}-error`;
        note.textContent = messages.join(' · ');

        control.setAttribute('aria-invalid', 'true');
        control.setAttribute('aria-describedby', note.id);
        cell.appendChild(note);
    });

    updateNavCounts();
}

let validationTimer = null;

function scheduleValidation() {
    clearTimeout(validationTimer);
    validationTimer = setTimeout(() => {
        applyValidation(validateSections(readRowsFromDom(), state.environments));
    }, 250);
}

// ------------------------------------------------------ menu y leyenda

const TAB_SECTIONS = {
    prefix: 'prefixMappings',
    complete: 'completeDatasetRules',
    parameters: 'parameterRules',
    libraries: 'libraries',
    blocks: 'blockTemplates'
};

/** "4" o "4 · 1 error" junto a cada seccion del menu. */
function updateNavCounts() {
    document.getElementById('count-environments').textContent = String(state.environments.length);

    Object.entries(TAB_SECTIONS).forEach(([tab, key]) => {
        const section = SECTIONS.find(candidate => candidate.key === key);
        const drawn = document.querySelectorAll(`#${section.listId} .card`).length;
        const total = drawn || state[key].length;
        const errors = new Set(currentErrors.filter(error => error.section === key).map(error => error.index)).size;
        const element = document.getElementById(`count-${tab}`);

        element.textContent = errors > 0 ? `${total} · ${errors} con error` : String(total);
        element.classList.toggle('has-error', errors > 0);
    });
}

/** Leyenda de colores al pie del menu: cada ambiente con su punto. */
function renderLegend() {
    document.getElementById('env-legend').innerHTML = state.environments
        .map(environment => `<div><i class="dot ${envClass(environment)}"></i>${escapeHtml(environment)}</div>`)
        .join('');
}

/** Vuelve a marcar lo que cambia entre los ambientes de una fila. */
function refreshRowDiffs(card) {
    const controls = Array.from(card.querySelectorAll('.c-env [data-env]'));

    controls.forEach(control => {
        const mirror = control.parentElement && control.parentElement.querySelector('.mirror');

        if (!mirror) {
            return;
        }

        const others = controls.filter(other => other !== control).map(other => other.value);
        mirror.innerHTML = diffMirrorHtml(control.value, othersByLine(control.value, others));
    });
}

/**
 * Guarda solo cuando ningun prefijo esta en dos tarjetas. Si hay uno repetido
 * pregunta cual se queda y vuelve a revisar: puede haber varios.
 */
function saveResolvingDuplicates() {
    const conflict = findPrefixDuplicate(state.prefixMappings);

    if (conflict) {
        showDuplicateDialog(conflict);
        return;
    }

    hideDuplicateDialog();

    const config = buildConfig(state);

    setStatus('Guardando...');

    vscode.postMessage({
        type: 'save',
        config
    });
}

// ------------------------------------------------------------ prefijos repetidos

/** Prefijo repetido esperando que el usuario elija. */
let pendingDuplicate = null;

/** Igual que normalize() del motor: el motor los considera el mismo prefijo. */
function prefixKey(value) {
    return String(value ?? '')
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .trim()
        .toUpperCase();
}

/** Los prefijos que reconoce una tarjeta: su nombre y el de cada ambiente. */
function cardPrefixes(mapping) {
    const values = [mapping.sourcePrefix, ...Object.values(mapping.targets || {})]
        .map(prefixKey)
        .filter(value => value.length > 0);

    return new Set(values);
}

/**
 * Primer prefijo que aparece en dos tarjetas, o null. Repetirlo dentro de una
 * misma tarjeta (TEST y DESARROLLO con el mismo valor) no es conflicto.
 */
function findPrefixDuplicate(prefixMappings) {
    const owner = new Map();

    for (let index = 0; index < prefixMappings.length; index++) {
        for (const value of cardPrefixes(prefixMappings[index])) {
            if (owner.has(value)) {
                return { value, earlier: owner.get(value), later: index };
            }

            owner.set(value, index);
        }
    }

    return null;
}

/**
 * Quita el prefijo repetido de una de las dos tarjetas. Sobrescribir deja el
 * valor en la tarjeta nueva (la de mas abajo); si no, queda en la anterior.
 * Solo se borra el campo repetido; una tarjeta que se queda sin valores se va.
 */
function resolvePrefixDuplicate(prefixMappings, conflict, overwrite) {
    const loserIndex = overwrite ? conflict.earlier : conflict.later;

    return prefixMappings
        .map((mapping, index) => {
            if (index !== loserIndex) {
                return mapping;
            }

            const targets = {};

            Object.entries(mapping.targets || {}).forEach(([environment, value]) => {
                if (prefixKey(value) !== conflict.value) {
                    targets[environment] = value;
                }
            });

            const sourcePrefix = prefixKey(mapping.sourcePrefix) === conflict.value
                ? (Object.values(targets)[0] || '')
                : mapping.sourcePrefix;

            return { sourcePrefix, targets };
        })
        .filter(mapping => Object.keys(mapping.targets).length > 0);
}

function cardLabel(mapping, index) {
    return mapping.sourcePrefix ? `"${mapping.sourcePrefix}"` : `#${index + 1}`;
}

/** Ambientes de la tarjeta donde aparece el prefijo, para ubicarlo rapido. */
function environmentsWith(mapping, value) {
    const environments = Object.entries(mapping.targets || {})
        .filter(([, target]) => prefixKey(target) === value)
        .map(([environment]) => environment);

    return environments.length > 0 ? ` (${environments.join(', ')})` : '';
}

function describeDuplicate(prefixMappings, conflict) {
    const earlier = prefixMappings[conflict.earlier];
    const later = prefixMappings[conflict.later];
    const earlierLabel = cardLabel(earlier, conflict.earlier);
    const laterLabel = cardLabel(later, conflict.later);

    return (
        `El prefijo ${conflict.value} ya existe en la tarjeta ${earlierLabel}` +
        `${environmentsWith(earlier, conflict.value)} y también está en ${laterLabel}` +
        `${environmentsWith(later, conflict.value)}. ¿Sobrescribir? ` +
        `"Sobrescribir" lo deja en ${laterLabel} y lo quita de ${earlierLabel}; ` +
        `"No sobrescribir" lo deja en ${earlierLabel} y lo quita de ${laterLabel}.`
    );
}

function showDuplicateDialog(conflict) {
    pendingDuplicate = conflict;

    document.getElementById('duplicate-message').textContent =
        describeDuplicate(state.prefixMappings, conflict);
    document.getElementById('duplicate-dialog').classList.remove('hidden');
    setStatus('Hay un prefijo repetido: elige cuál se queda.', true);

    document.getElementById('duplicate-overwrite').focus();
}

function hideDuplicateDialog() {
    pendingDuplicate = null;
    document.getElementById('duplicate-dialog').classList.add('hidden');
}

function onDuplicateChoice(overwrite) {
    if (!pendingDuplicate) {
        return;
    }

    state.prefixMappings = resolvePrefixDuplicate(state.prefixMappings, pendingDuplicate, overwrite);
    pendingDuplicate = null;

    renderAll();
    saveResolvingDuplicates();
}

function onDuplicateCancel() {
    if (!pendingDuplicate) {
        return;
    }

    hideDuplicateDialog();
    setStatus('No se guardó: corrige el prefijo repetido y vuelve a guardar.', true);
    document.getElementById('save').focus();
}

function onReload() {
    setStatus('Recargando...');
    vscode.postMessage({ type: 'ready' });
}

function onMessage(event) {
    const message = event.data;

    if (message.type === 'load') {
        loadFailed = false;
        state = normalize(message.config || {});
        renderAll();
        setStatus('');
    }

    if (message.type === 'suggestResult') {
        onSuggestResult(message);
    }

    if (message.type === 'tryResult') {
        onTryResult(message);
    }

    if (message.type === 'loadError') {
        loadFailed = true;
        setStatus(`No se pudo leer la configuración: ${message.error || 'error desconocido'}`, true);
    }

    if (message.type === 'externalChange') {
        setStatus(
            'La configuración cambió fuera del panel (por ejemplo, un prefijo agregado desde el JCL). ' +
            'Pulsa Recargar antes de guardar para no perder ese cambio.',
            true
        );
    }

    if (message.type === 'saved') {
        if (message.ok) {
            setStatus(`Guardado en ${message.path || 'la configuración'}`);
        } else {
            setStatus(`No se pudo guardar: ${message.error || 'error desconocido'}`, true);
        }
    }
}

function normalize(config) {
    const environments = deriveEnvironments(config);
    const { libraries, blocks } = splitBlockTemplates(config.blockTemplates);

    return {
        environments,
        prefixMappings: (config.prefixMappings || []).map(mapping => ({
            sourcePrefix: mapping.sourcePrefix || '',
            targets: mapping.environmentTargets || {}
        })),
        completeDatasetRules: (config.completeDatasetRules || []).map(rule => ({
            name: rule.name || '',
            environments: rule.environments || {}
        })),
        parameterRules: (config.parameterRules || []).map(rule => ({
            parameter: rule.parameter || '',
            values: rule.values || {}
        })),
        libraries,
        blockTemplates: blocks,
        ignoredPrefixes: Array.isArray(config.ignoredPrefixes)
            ? config.ignoredPrefixes.map(prefix => String(prefix).trim()).filter(Boolean)
            : []
    };
}

function deriveEnvironments(config) {
    const envs = new Set();

    const add = value => {
        if (value && String(value).trim().length > 0) {
            envs.add(String(value).trim());
        }
    };

    (config.prefixMappings || []).forEach(mapping => {
        Object.keys(mapping.environmentTargets || {}).forEach(add);
    });

    (config.completeDatasetRules || []).forEach(rule => {
        Object.keys(rule.environments || {}).forEach(add);
    });

    Object.values(config.blockTemplates || {}).forEach(byEnvironment => {
        Object.keys(byEnvironment || {}).forEach(add);
    });

    (config.parameterRules || []).forEach(rule => {
        Object.keys(rule.values || {}).forEach(add);
    });

    if (envs.size === 0) {
        return ['DESARROLLO', 'TEST', 'PRODUCCION'];
    }

    // Por ciclo de vida (Desarrollo → Test → Produccion), no alfabetico.
    return orderEnvironments(Array.from(envs).sort());
}

function renderAll() {
    document.getElementById('environments').value = state.environments.join(', ');
    document.getElementById('ignored-prefixes').value = (state.ignoredPrefixes || []).join(', ');

    resetPendingRemoval();
    SECTIONS.forEach(renderSection);
    renderLegend();
    applyValidation(validateSections(readRowsFromState(), state.environments));
    scheduleTry();
}

function renderSection(section) {
    const list = document.getElementById(section.listId);
    list.innerHTML = '';

    const items = state[section.key];

    // La cabecera con los ambientes solo tiene sentido en la vista de columnas
    // y cuando hay al menos una regla.
    const head = document.getElementById(headId(section));
    head.innerHTML = items.length > 0 && section.layout === 'columns' ? buildHead(section) : '';
    setEnvironmentColumns(head);
    setEnvironmentColumns(list);
    head.classList.toggle('wide', Boolean(section.wide));
    list.classList.toggle('wide', Boolean(section.wide));

    // El buscador solo aparece cuando la lista es larga de verdad.
    document.getElementById(toolbarId(section))
        .classList.toggle('hidden', items.length < SEARCH_THRESHOLD);

    // Estado vacio: explica para que sirve la seccion en vez de dejar el hueco.
    if (items.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'empty';
        empty.innerHTML = `<p>${section.empty}</p>`;
        list.appendChild(empty);
        document.getElementById(countId(section)).textContent = '';
        return;
    }

    items.forEach((item, index) => {
        list.appendChild(buildCard(section, item, index));
    });

    applyFilter(section);
}

/*
 * Buscador. Los ids salen del listId ('prefix-list' -> 'prefix-search') para no
 * repetir tres campos mas por seccion; el HTML de configWebView.ts tiene que
 * respetar esa convencion.
 */
function searchId(section) {
    return section.listId.replace('-list', '-search');
}

function countId(section) {
    return section.listId.replace('-list', '-count');
}

function toolbarId(section) {
    return section.listId.replace('-list', '-toolbar');
}

/** Compara sin distinguir mayusculas ni acentos: se busca a mano y apurado. */
function searchKey(value) {
    return String(value)
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
}

function matchesQuery(values, query) {
    if (!query) {
        return true;
    }

    return values.some(value => searchKey(value).includes(query));
}

/**
 * Filtra ESCONDIENDO tarjetas, nunca sacandolas del DOM. collectState() arma la
 * config leyendo las tarjetas dibujadas, asi que una regla que no este en el DOM
 * desaparece del archivo al guardar, sin ningun error visible. Si algun dia esto
 * pasa a re-renderizar solo lo que coincide, collectState tiene que dejar de leer
 * el DOM primero.
 */
function applyFilter(section) {
    const cards = document.querySelectorAll(`#${section.listId} .card`);
    const query = searchKey(document.getElementById(searchId(section)).value.trim());

    let visible = 0;

    cards.forEach(card => {
        const values = Array.from(card.querySelectorAll('input, textarea'))
            .map(control => control.value);

        const match = matchesQuery(values, query);
        card.classList.toggle('hidden', !match);

        if (match) {
            visible++;
        }
    });

    document.getElementById(countId(section)).textContent =
        describeCount(visible, cards.length, query);
}

function describeCount(visible, total, query) {
    if (total === 0) {
        return '';
    }

    if (!query) {
        return `${total} en total`;
    }

    if (visible === 0) {
        return `Ninguna de las ${total} coincide`;
    }

    return `${visible} de ${total}`;
}

/**
 * Una regla es una fila de la tabla: nombre, un campo por ambiente y Eliminar.
 * Los nombres de ambiente se ven en la cabecera de la tabla; cada campo lleva
 * ademas su <label> (oculto en la vista de columnas) para el lector de pantalla.
 *
 * La clase "card" se mantiene aunque ya no se vea como tarjeta: collectState()
 * y applyFilter() buscan las reglas por ese selector.
 */
function buildCard(section, item, index) {
    const card = document.createElement('div');
    card.className = `card layout-${section.layout}`;

    const headerId = `${section.listId}-${index}-name`;

    // Todos los valores de la fila, para marcar en cada uno lo que lo distingue.
    const rowValues = state.environments.map(environment => section.fieldValue(item, environment));

    const fields = state.environments
        .map((environment, envIndex) => {
            const fieldId = `${section.listId}-${index}-env${envIndex}`;
            const value = section.fieldValue(item, environment);

            const control = section.multiline
                ? `<textarea id="${fieldId}"
                        class="${section.fieldClass}"
                        data-index="${index}"
                        data-env="${escapeHtml(environment)}"
                        placeholder="${escapeHtml(section.fieldPlaceholder)}"
                        rows="${Math.max(2, String(value).split('\n').length)}"
                        spellcheck="false"
                    >${escapeHtml(value)}</textarea>`
                : `<input type="text"
                        id="${fieldId}"
                        class="${section.fieldClass}"
                        data-index="${index}"
                        data-env="${escapeHtml(environment)}"
                        placeholder="${escapeHtml(section.fieldPlaceholder)}"
                        spellcheck="false"
                        title="${escapeHtml(value)}"
                        value="${escapeHtml(value)}" />`;

            const others = rowValues.filter((_value, other) => other !== envIndex);
            const mirror = diffMirrorHtml(value, othersByLine(value, others));

            return `
                <div class="cell c-env ${envClass(environment)}">
                    <label for="${fieldId}" class="env-label"><i class="dot" aria-hidden="true"></i>${escapeHtml(environment)}</label>
                    <div class="diffbox"><div class="mirror" aria-hidden="true">${mirror}</div>${control}</div>
                </div>
            `;
        })
        .join('');

    const title = section.headerValue(item) || `sin nombre (#${index + 1})`;

    card.innerHTML = `
        <div class="cell c-name">
            <label for="${headerId}" class="name-label">${escapeHtml(section.headerLabel)}</label>
            <input type="text"
                id="${headerId}"
                class="${section.headerClass}"
                placeholder="${escapeHtml(section.headerPlaceholder)}"
                spellcheck="false"
                title="${escapeHtml(section.headerValue(item))}"
                value="${escapeHtml(section.headerValue(item))}" />
        </div>
        ${fields}
        <div class="cell c-remove">
            <button class="remove"
                data-index="${index}"
                aria-label="Eliminar ${escapeHtml(title)}">Eliminar</button>
        </div>
    `;

    return card;
}

/** Cabecera de la tabla de una seccion: el nombre de la regla y los ambientes. */
function buildHead(section) {
    return `<span>${escapeHtml(section.headerLabel)}</span>` +
        state.environments.map(environment =>
            `<span class="h-env ${envClass(environment)}"><i class="dot"></i>${escapeHtml(environment)}</span>`
        ).join('') +
        '<span></span>';
}

function headId(section) {
    return section.listId.replace('-list', '-head');
}

/**
 * La cantidad de columnas depende de los ambientes. Se pasa como variable CSS
 * desde JS: el CSP del panel bloquea los atributos style="" en el HTML.
 */
function setEnvironmentColumns(element) {
    if (element && element.style && element.style.setProperty) {
        element.style.setProperty('--envs', String(Math.max(1, state.environments.length)));
    }
}

function collectState() {
    const environments = parseEnvironments(
        document.getElementById('environments').value
    );

    const prefixMappings = [];
    document.querySelectorAll('#prefix-list .card').forEach(card => {
        const sourcePrefix = card.querySelector('.prefix-source').value.trim();
        const environmentTargets = {};

        card.querySelectorAll('.prefix-target').forEach(input => {
            const environment = input.dataset.env;
            const value = input.value.trim();

            if (environment && value) {
                environmentTargets[environment] = value;
            }
        });

        if (sourcePrefix || Object.keys(environmentTargets).length > 0) {
            prefixMappings.push({
                sourcePrefix,
                targets: environmentTargets
            });
        }
    });

    const completeDatasetRules = [];
    document.querySelectorAll('#complete-list .card').forEach(card => {
        const name = card.querySelector('.complete-name').value.trim();
        const environmentsMap = {};

        card.querySelectorAll('.complete-value').forEach(input => {
            const environment = input.dataset.env;
            const value = input.value.trim();

            if (environment && value) {
                environmentsMap[environment] = value;
            }
        });

        if (name || Object.keys(environmentsMap).length > 0) {
            completeDatasetRules.push({
                name,
                environments: environmentsMap
            });
        }
    });

    const parameterRules = [];
    document.querySelectorAll('#parameter-list .card').forEach(card => {
        const parameter = card.querySelector('.parameter-name').value.trim();
        const values = {};

        card.querySelectorAll('.parameter-value').forEach(input => {
            const environment = input.dataset.env;
            const value = input.value.trim();

            if (environment && value) {
                values[environment] = value;
            }
        });

        if (parameter || Object.keys(values).length > 0) {
            parameterRules.push({
                parameter,
                values
            });
        }
    });

    const libraries = [];
    document.querySelectorAll('#library-list .card').forEach(card => {
        const name = card.querySelector('.library-name').value.trim();
        const datasets = {};

        card.querySelectorAll('.library-datasets').forEach(textarea => {
            const environment = textarea.dataset.env;
            const values = textarea.value
                .split(/\r?\n/)
                .map(line => line.trim())
                .filter(line => line.length > 0);

            if (environment && values.length > 0) {
                datasets[environment] = values;
            }
        });

        if (name || Object.keys(datasets).length > 0) {
            libraries.push({
                name,
                datasets
            });
        }
    });

    const blockTemplates = [];
    document.querySelectorAll('#block-list .card').forEach(card => {
        const name = card.querySelector('.block-name').value.trim();
        const templates = {};

        card.querySelectorAll('.block-template').forEach(textarea => {
            const environment = textarea.dataset.env;
            const lines = textarea.value
                .split(/\r?\n/)
                .filter(line => line.trim().length > 0);

            if (environment && lines.length > 0) {
                templates[environment] = lines;
            }
        });

        if (name || Object.keys(templates).length > 0) {
            blockTemplates.push({
                name,
                templates
            });
        }
    });

    // Mismo separador que la lista de ambientes; en mayusculas como los prefijos.
    const ignoredPrefixes = parseEnvironments(document.getElementById('ignored-prefixes').value)
        .map(prefix => prefix.toUpperCase());

    return {
        environments,
        prefixMappings,
        completeDatasetRules,
        parameterRules,
        libraries,
        blockTemplates,
        ignoredPrefixes: [...new Set(ignoredPrefixes)]
    };
}

function buildConfig(currentState) {
    const prefixMappings = currentState.prefixMappings
        .map(mapping => ({
            sourcePrefix: mapping.sourcePrefix,
            environmentTargets: mapping.targets
        }))
        .filter(mapping => {
            return (
                mapping.sourcePrefix ||
                Object.keys(mapping.environmentTargets || {}).length > 0
            );
        });

    const completeDatasetRules = currentState.completeDatasetRules
        .map(rule => ({
            name: rule.name,
            environments: rule.environments
        }))
        .filter(rule => {
            return (
                rule.name ||
                Object.keys(rule.environments || {}).length > 0
            );
        });

    const parameterRules = currentState.parameterRules
        .map(rule => ({
            parameter: rule.parameter,
            values: rule.values
        }))
        .filter(rule => {
            return (
                rule.parameter ||
                Object.keys(rule.values || {}).length > 0
            );
        });

    // Librerias y bloques comparten destino: blockTemplates. Las librerias se
    // escriben primero para que un bloque literal del mismo nombre, que es la
    // forma mas explicita, quede como version final.
    const blockTemplates = {};

    currentState.libraries.forEach(library => {
        if (!library.name) {
            return;
        }

        const templates = {};

        Object.entries(library.datasets || {}).forEach(([environment, datasets]) => {
            if (Array.isArray(datasets) && datasets.length > 0) {
                templates[environment] = datasets.map((dataset, index) =>
                    buildLibraryLine(library.name, dataset, index === 0)
                );
            }
        });

        if (Object.keys(templates).length > 0) {
            blockTemplates[library.name] = templates;
        }
    });

    currentState.blockTemplates.forEach(block => {
        if (!block.name) {
            return;
        }

        if (Object.keys(block.templates || {}).length > 0) {
            blockTemplates[block.name] = block.templates;
        }
    });

    const config = {
        prefixMappings,
        completeDatasetRules,
        parameterRules,
        blockTemplates
    };

    // Solo si hay alguno, para no ensuciar el JSON de quien no lo usa.
    if (Array.isArray(currentState.ignoredPrefixes) && currentState.ignoredPrefixes.length > 0) {
        config.ignoredPrefixes = currentState.ignoredPrefixes;
    }

    return config;
}

function parseEnvironments(value) {
    const parts = String(value || '')
        .split(/[\n,;]+/)
        .map(part => part.trim())
        .filter(part => part.length > 0);

    return [...new Set(parts)];
}

function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function setStatus(text, isError) {
    const element = document.getElementById('status');

    // El contenedor es role="status" aria-live="polite", asi que cambiar el
    // texto basta para que un lector de pantalla lo anuncie.
    element.textContent = text || '';
    element.classList.toggle('error', Boolean(isError));
}

// ------------------------------------------- precarga de los demas ambientes

/*
 * Al escribir el nombre de una regla (un dataset completo o un prefijo), la
 * extension sugiere el valor de cada ambiente cambiando solo lo que depende
 * del ambiente (core/ruleSuggest.ts). Se llenan solo los campos vacios o que
 * ya eran sugerencia: lo que el usuario escribio no se pisa.
 */
const SUGGEST_KINDS = {
    prefixMappings: 'prefix',
    completeDatasetRules: 'dataset'
};

let suggestTimer = null;
let suggestRequest = 0;
let suggestTarget = null;

function scheduleSuggest(card, section) {
    clearTimeout(suggestTimer);
    suggestTimer = setTimeout(() => {
        const header = card.querySelector(`.${section.headerClass}`);

        suggestRequest++;
        suggestTarget = { id: suggestRequest, card, section };

        vscode.postMessage({
            type: 'suggestRule',
            requestId: suggestRequest,
            kind: SUGGEST_KINDS[section.key],
            name: header ? header.value : '',
            environments: parseEnvironments(document.getElementById('environments').value),
            config: buildConfig(collectState())
        });
    }, 300);
}

/**
 * Lo que queda en cada campo: si estaba vacio o era sugerencia, toma el valor
 * sugerido; si lo escribio el usuario, queda igual. Pura, para probarla.
 * fields: [{ env, value, suggested }] -> mismo formato.
 */
function mergeSuggestion(fields, values) {
    return fields.map(field => {
        if (String(field.value).trim() !== '' && !field.suggested) {
            return field;
        }

        const value = values[field.env] || '';
        return { env: field.env, value, suggested: value !== '' };
    });
}

function onSuggestResult(message) {
    if (!suggestTarget || message.requestId !== suggestTarget.id) {
        return;
    }

    const { card, section } = suggestTarget;
    const controls = Array.from(card.querySelectorAll(`.${section.fieldClass}`));
    const merged = mergeSuggestion(
        controls.map(control => ({
            env: control.dataset.env,
            value: control.value,
            suggested: control.dataset.suggested === 'true'
        })),
        message.values || {}
    );

    let filled = 0;

    controls.forEach((control, index) => {
        const next = merged[index];

        if (next.value !== control.value || next.suggested !== (control.dataset.suggested === 'true')) {
            control.value = next.value;
            control.title = next.value;

            if (next.suggested) {
                control.dataset.suggested = 'true';
                filled++;
            } else {
                delete control.dataset.suggested;
            }
        }
    });

    if (filled > 0) {
        setStatus('Ambientes precargados: revísalos.');
    }

    refreshRowDiffs(card);
    scheduleValidation();
    scheduleTry();
}

// ------------------------------------------------------- probador en vivo

/*
 * El panel no tiene el motor: manda el texto y la config en pantalla a la
 * extension, que corre el mismo motor que cambia los JCL (core/ruleTester.ts)
 * y devuelve el resultado por ambiente. requestId descarta respuestas viejas
 * si se sigue escribiendo.
 */
let tryTimer = null;
let tryRequest = 0;

function bindTester() {
    const input = document.getElementById('tester-input');
    const toggle = document.getElementById('tester-toggle');
    const saved = (vscode.getState && vscode.getState()) || {};

    input.value = saved.testerInput || '';
    setTesterOpen(saved.testerOpen !== false);

    input.addEventListener('input', () => {
        rememberTester();
        scheduleTry();
    });

    toggle.addEventListener('click', () => {
        setTesterOpen(toggle.getAttribute('aria-expanded') !== 'true');
        rememberTester();
    });
}

function setTesterOpen(open) {
    document.getElementById('tester-toggle').setAttribute('aria-expanded', String(open));
    document.getElementById('tester-body').classList.toggle('hidden', !open);
}

/** Lo escrito y si esta abierto sobreviven a cerrar y abrir el panel. */
function rememberTester() {
    if (!vscode.setState) {
        return;
    }

    const current = (vscode.getState && vscode.getState()) || {};
    vscode.setState(Object.assign({}, current, {
        testerInput: document.getElementById('tester-input').value,
        testerOpen: document.getElementById('tester-toggle').getAttribute('aria-expanded') === 'true'
    }));
}

function scheduleTry() {
    clearTimeout(tryTimer);
    tryTimer = setTimeout(runTry, 200);
}

function runTry() {
    const input = document.getElementById('tester-input').value;

    if (!input.trim() || loadFailed) {
        document.getElementById('tester-output').innerHTML = '';
        return;
    }

    tryRequest++;
    vscode.postMessage({
        type: 'tryRules',
        requestId: tryRequest,
        input,
        environments: parseEnvironments(document.getElementById('environments').value),
        config: buildConfig(collectState())
    });
}

function onTryResult(message) {
    if (message.requestId !== tryRequest) {
        return;
    }

    const output = document.getElementById('tester-output');

    output.innerHTML = message.error
        ? `<p class="tester-error">No se pudo probar: ${escapeHtml(message.error)}</p>`
        : renderTryResults(message.output, document.getElementById('tester-input').value);
}

/**
 * Una fila por ambiente: el resultado con lo que cambia marcado en su color y,
 * al costado, que regla lo cambio. Pura, para poder probarla.
 */
function renderTryResults(output, input) {
    if (!output || !output.results || output.results.length === 0) {
        return '';
    }

    return output.results.map(result => {
        const marked = diffMirrorHtml(result.text, othersByLine(result.text, [input]));
        const notes = [];

        if (result.reasons.length > 0) {
            notes.push(result.reasons.map(escapeHtml).join(' · '));
        } else if (!result.changed) {
            notes.push('sin cambios');
        }

        result.unknownPrefixes.forEach(prefix => {
            notes.push(`<span class="warn">prefijo ${escapeHtml(prefix)} sin configurar</span>`);
        });

        result.warnings.forEach(warning => {
            notes.push(`<span class="warn">${escapeHtml(warning)}</span>`);
        });

        return `
            <div class="try-row ${envClass(result.environment)}">
                <span class="try-env"><i class="dot" aria-hidden="true"></i>${escapeHtml(result.environment)}</span>
                <pre class="try-text">${marked}</pre>
                <span class="try-why">${notes.join(' · ')}</span>
            </div>`;
    }).join('');
}

// Al final: init() puede dibujar en el acto (al recibir la config), y para eso
// todas las constantes y funciones de arriba ya tienen que estar declaradas.
init();
