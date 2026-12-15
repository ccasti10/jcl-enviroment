const vscode = acquireVsCodeApi();

/**
 * Panel "Analisis de <JCL>". Dibuja lo que devuelve core/jclAnalyzer.ts y, al
 * guardar, manda solo las filas marcadas. No pasa por tsc: se carga tal cual.
 *
 * Diseño: tablas planas al estilo del editor de Configuracion de VS Code, una
 * columna por ambiente para comparar de un vistazo. El ambiente del JCL va en
 * gris y fijo: es lo que el archivo ya dice.
 *
 * renderResultHtml() es una funcion pura (resultado -> HTML) para poder probar
 * etiquetas e ids sin un navegador; ver src/test/analysisWebView.test.ts.
 */

const MAX_LINES_SHOWN = 6;

init();

function init() {
    document.getElementById('reanalyze').addEventListener('click', () => {
        setStatus('Analizando…');
        vscode.postMessage({ type: 'reanalyze' });
    });

    document.getElementById('save').addEventListener('click', onSave);

    const content = document.getElementById('content');

    content.addEventListener('change', event => {
        const radio = event.target.closest && event.target.closest('input[type="radio"]');

        if (radio) {
            radio.closest('.row').dataset.action = radio.value;
        }

        updateSummary();
    });

    content.addEventListener('input', event => {
        refreshDiff(event.target);
        updateSummary();
    });

    // El espejo tiene que seguir al campo si este se desplaza (scroll no burbujea).
    content.addEventListener('scroll', event => syncMirror(event.target), true);

    content.addEventListener('click', event => {
        const link = event.target.closest && event.target.closest('button.line');

        if (link) {
            vscode.postMessage({ type: 'reveal', line: Number(link.dataset.line) });
        }
    });

    window.addEventListener('message', onMessage);
    vscode.postMessage({ type: 'ready' });
}

function onMessage(event) {
    const message = event.data;

    if (message.type === 'result') {
        const environment = message.result.environment;

        document.getElementById('file').textContent = message.fileName;
        document.getElementById('environment').textContent = environment;
        document.getElementById('environment-dot').className = `dot ${envClass(environment)}`;
        document.getElementById('keep').innerHTML =
            `<i class="dot ${envClass(environment)}"></i>${escapeHtml(environment)} queda como está en el JCL`;
        document.getElementById('content').innerHTML = renderResultHtml(message.result);

        // El ancho va por CSSOM: el CSP bloquea style="" escrito en el HTML.
        const meter = document.querySelector('.meter');

        if (meter) {
            meter.querySelector('span').style.width = `${meter.getAttribute('aria-valuenow')}%`;
        }

        updateSummary();
    }

    if (message.type === 'error') {
        document.getElementById('content').innerHTML =
            `<p class="notice error">No se pudo analizar: ${escapeHtml(message.error)}</p>`;
    }

    if (message.type === 'saved') {
        if (message.ok) {
            setStatus(`Guardado en ${message.path}. Se volvió a analizar.`);
        } else if (message.cancelled) {
            setStatus('No se guardó nada: cancelaste la pregunta del prefijo repetido.', true);
        } else {
            setStatus(`No se pudo guardar: ${message.error || 'error desconocido'}`, true);
        }
    }
}

// ------------------------------------------------------------------ render

function renderResultHtml(result) {
    const pendingParameters = result.parameters.filter(p => p.status === 'unconfigured');
    const wrongValues = result.parameters.filter(p => p.status === 'unknownValue');
    const okParameters = result.parameters.filter(p => p.status === 'configured');
    const libraries = result.libraries || [];
    const notes = result.notes || [];
    const pending = libraries.length + result.unknownPrefixes.length + result.embeddedDatasets.length + pendingParameters.length;

    const configuredCount = okParameters.length + result.configuredPrefixes.length;
    const parts = [summaryStrip(result, pending, configuredCount, libraries.length, pendingParameters.length)];

    if (pending === 0 && wrongValues.length === 0) {
        parts.push(
            '<p class="notice done"><strong>Nada pendiente.</strong> Todo lo que depende del ambiente ' +
            'en este JCL ya tiene regla.</p>'
        );
    }

    notes.forEach(note => parts.push(`<p class="notice">${escapeHtml(note)}</p>`));
    wrongValues.forEach(finding => parts.push(wrongValueNotice(finding)));

    if (libraries.length > 0) {
        parts.push(group('libraries', 'Librerías', libraries.length, 'Bloque', result, false,
            libraries.map((finding, index) => libraryRow(finding, index, result)).join(''),
            'Se cambian como bloque entero: cada ambiente puede tener otras librerías u otra cantidad. Un dataset por línea.'));
    }

    if (result.unknownPrefixes.length > 0) {
        parts.push(group('prefixes', 'Prefijos', result.unknownPrefixes.length, 'Prefijo', result, true,
            result.unknownPrefixes.map((finding, index) => prefixRow(finding, index, result)).join('')));
    }

    if (result.embeddedDatasets.length > 0) {
        parts.push(group('embedded', 'Datasets que cambian por dentro', result.embeddedDatasets.length, 'Dataset', result, false,
            result.embeddedDatasets.map((finding, index) => embeddedRow(finding, index, result)).join(''),
            'Llevan un valor de ambiente en el medio. Se guardan como dataset completo.'));
    }

    if (pendingParameters.length > 0) {
        parts.push(group('parameters', 'Parámetros sin regla', pendingParameters.length, 'Parámetro', result, false,
            pendingParameters.map((finding, index) => parameterRow(finding, index, result)).join(''),
            'Vienen sin marcar: márcalos solo si cambian entre ambientes.'));
    }

    const ok = okParameters.map(p => `${p.parameter}=${p.value}`).concat(result.configuredPrefixes);

    if (ok.length > 0) {
        parts.push(
            '<p class="configured"><span class="label">Ya configurados</span>' +
            ok.map(item => `<code>${escapeHtml(item)}</code>`).join('') +
            '</p>'
        );
    }

    return parts.join('');
}

/**
 * Franja de resumen: cuanto falta, de que tipo, y cuanto ya esta configurado.
 * La barra muestra la proporcion configurada sobre el total encontrado.
 */
function summaryStrip(result, pending, configured, libraries, parameters) {
    const stats = [
        ['pending', 'Pendientes', pending, pending === 1 ? 'por configurar' : 'por configurar']
    ];

    if (libraries > 0) {
        stats.push(['', 'Librerías', libraries, result.libraries.map(l => l.name).join(', ')]);
    }

    if (result.unknownPrefixes.length > 0) {
        stats.push(['', 'Prefijos', result.unknownPrefixes.length, result.unknownPrefixes.map(p => p.prefix).slice(0, 3).join(', ')]);
    }

    if (result.embeddedDatasets.length + parameters > 0) {
        stats.push(['', 'Otros', result.embeddedDatasets.length + parameters, 'datasets y parámetros']);
    }

    stats.push(['ok', 'Ya configurados', configured, 'cambian solos']);

    const total = pending + configured;
    const percent = total === 0 ? 100 : Math.round((configured / total) * 100);

    return `
        <div class="stats" role="group" aria-label="Resumen del análisis">
            ${stats.map(([kind, label, value, detail]) => `
                <div class="stat ${kind}">
                    <div class="k">${escapeHtml(label)}</div>
                    <div class="v">${value}<small>${escapeHtml(detail)}</small></div>
                </div>`).join('')}
        </div>
        <div class="meter" role="progressbar" aria-label="Configurado" aria-valuemin="0" aria-valuemax="100"
            aria-valuenow="${percent}"><span></span></div>`;
}

/**
 * Una seccion: titulo chico en mayusculas y una tabla con una columna por
 * ambiente. Los encabezados de ambiente son visuales; cada campo lleva ademas
 * su propio <label> (oculto) para los lectores de pantalla.
 */
function group(id, title, count, itemHeader, result, withAction, rows, help) {
    const environments = result.environments.map(environment => {
        const current = environment === result.environment;

        return `<th scope="col" class="c-env ${envClass(environment)}${current ? ' current' : ''}">` +
            `<i class="dot" aria-hidden="true"></i>${escapeHtml(environment)}` +
            `${current ? '<span class="tag">actual</span>' : ''}</th>`;
    }).join('');

    return `
        <section class="group" aria-labelledby="sec-${id}">
            <h2 id="sec-${id}">${escapeHtml(title)}<span class="count">${count} pendiente${count === 1 ? '' : 's'}</span></h2>
            ${help ? `<p class="help">${escapeHtml(help)}</p>` : ''}
            <table class="grid">
                <thead>
                    <tr>
                        <th scope="col" class="c-check"><span class="sr-only">Incluir</span></th>
                        <th scope="col" class="c-item">${escapeHtml(itemHeader)}</th>
                        ${environments}
                        ${withAction ? '<th scope="col" class="c-action">Acción</th>' : ''}
                    </tr>
                </thead>
                <tbody>${rows}</tbody>
            </table>
        </section>`;
}

function prefixRow(finding, index, result) {
    const id = `prefix-${index}`;
    const action = finding.suggestedAction;
    const origin = finding.basedOn
        ? `según ${escapeHtml(finding.basedOn)}`
        : 'no se parece a ninguna regla';

    return `
        <tr class="row" data-kind="prefix" data-key="${escapeHtml(finding.prefix)}" data-action="${action}">
            ${checkCell(id, true)}
            ${itemCell(id, finding.prefix, finding.lines)}
            ${valueCells(id, finding.values, result, 'input')}
            <td class="c-action">
                <fieldset class="choice">
                    <legend class="sr-only">Qué hacer con ${escapeHtml(finding.prefix)}</legend>
                    ${radio(id, 'add', 'Agregar', action === 'add')}<span class="sep" aria-hidden="true">·</span>${radio(id, 'ignore', 'Ignorar', action === 'ignore')}
                </fieldset>
                <div class="meta">${origin}</div>
            </td>
        </tr>`;
}

/**
 * Un JOBLIB/STEPLIB: una lista por ambiente. Las lineas originales viajan en
 * data-raw porque son la plantilla del ambiente actual si no se tocan.
 */
function libraryRow(finding, index, result) {
    const id = `library-${index}`;
    const lists = {};

    result.environments.forEach(environment => {
        lists[environment] = (finding.values[environment] || []).join('\n');
    });

    return `
        <tr class="row" data-kind="library" data-key="${escapeHtml(finding.name)}"
            data-environment="${escapeHtml(result.environment)}" data-raw="${escapeHtml(JSON.stringify(finding.rawLines))}">
            ${checkCell(id, true)}
            ${itemCell(id, finding.name, finding.lines,
                `${finding.rawLines.length} librería${finding.rawLines.length === 1 ? '' : 's'}`)}
            ${valueCells(id, lists, result, 'textarea')}
        </tr>`;
}

function embeddedRow(finding, index, result) {
    const id = `embedded-${index}`;

    return `
        <tr class="row" data-kind="embedded" data-key="${escapeHtml(finding.dataset)}">
            ${checkCell(id, true)}
            ${itemCell(id, finding.dataset, finding.lines,
                `lleva ${escapeHtml(finding.token)} (${escapeHtml(finding.source)})`)}
            ${valueCells(id, finding.values, result, 'input')}
        </tr>`;
}

function parameterRow(finding, index, result) {
    const id = `parameter-${index}`;
    const values = {};

    result.environments.forEach(environment => {
        values[environment] = finding.value;
    });

    return `
        <tr class="row" data-kind="parameter" data-key="${escapeHtml(finding.parameter)}">
            ${checkCell(id, false)}
            ${itemCell(id, `${finding.parameter}=${finding.value}`, finding.lines)}
            ${valueCells(id, values, result, 'input')}
        </tr>`;
}

function wrongValueNotice(finding) {
    return `
        <p class="notice">
            <code>${escapeHtml(finding.parameter)}=${escapeHtml(finding.value)}</code>
            (${linesText(finding.lines)}): la regla ${escapeHtml(finding.parameter)} no tiene este valor,
            así que no cambiará. Revísala en el panel de configuración.
        </p>`;
}

function checkCell(id, checked) {
    return `<td class="c-check"><input type="checkbox" id="${id}-on"${checked ? ' checked' : ''} /></td>`;
}

function itemCell(id, name, lines, extra) {
    return `
        <td class="c-item">
            <label for="${id}-on" class="name">${escapeHtml(name)}</label>
            <div class="meta">${linesText(lines)}${extra ? ` · ${extra}` : ''}</div>
        </td>`;
}

function radio(id, value, label, checked) {
    return `<input type="radio" name="${id}-action" id="${id}-${value}" value="${value}"${checked ? ' checked' : ''} />` +
        `<label for="${id}-${value}">${label}</label>`;
}

/**
 * Una celda por ambiente. El campo del ambiente actual es de solo lectura.
 * Cada campo tiene su <label> propio (oculto): la tabla lo muestra en la
 * cabecera, pero el lector de pantalla necesita el nombre en el campo.
 */
function valueCells(id, values, result, control) {
    const currentValue = values[result.environment] ?? '';

    return result.environments.map((environment, envIndex) => {
        const fieldId = `${id}-env${envIndex}`;
        const isCurrent = environment === result.environment;
        const value = values[environment] ?? '';
        const label = `<label for="${fieldId}" class="sr-only">${escapeHtml(environment)}${isCurrent ? ' (este JCL)' : ''}</label>`;
        const readonly = isCurrent ? ' readonly' : '';

        const field = control === 'textarea'
            ? `<textarea id="${fieldId}" data-env="${escapeHtml(environment)}" rows="${Math.max(2, String(value).split('\n').length)}"` +
                ` spellcheck="false"${readonly}>${escapeHtml(value)}</textarea>`
            : `<input type="text" id="${fieldId}" data-env="${escapeHtml(environment)}" value="${escapeHtml(value)}"` +
                ` spellcheck="false"${readonly} />`;

        // Detras del campo, el mismo texto invisible con lo que cambia marcado
        // respecto del ambiente actual. El ambiente actual no se compara.
        const mirror = isCurrent ? escapeHtml(value) : diffMirrorHtml(value, othersByLine(value, [currentValue]));

        return `<td class="c-env ${envClass(environment)}${isCurrent ? ' current' : ''}">${label}` +
            `<div class="diffbox"><div class="mirror" aria-hidden="true">${mirror}</div>${field}</div></td>`;
    }).join('');
}

/** Vuelve a marcar lo que cambia cuando se edita un valor. */
function refreshDiff(control) {
    const box = control && control.closest && control.closest('.diffbox');
    const row = box && box.closest('.row');

    if (!box || !row || control.readOnly) {
        return;
    }

    const current = row.querySelector('[data-env][readonly]');
    box.querySelector('.mirror').innerHTML =
        diffMirrorHtml(control.value, othersByLine(control.value, [current ? current.value : '']));
    syncMirror(control);
}

function syncMirror(control) {
    const box = control && control.closest && control.closest('.diffbox');
    const mirror = box && box.querySelector('.mirror');

    if (mirror) {
        mirror.scrollLeft = control.scrollLeft;
        mirror.scrollTop = control.scrollTop;
    }
}

function linesText(lines) {
    const ranges = [];

    // 23, 24, 25, 26, 27 se muestra como 23–27: un bloque se lee mejor como rango.
    lines.forEach(line => {
        const last = ranges[ranges.length - 1];

        if (last && line === last[1] + 1) {
            last[1] = line;
        } else {
            ranges.push([line, line]);
        }
    });

    const shown = ranges.slice(0, MAX_LINES_SHOWN).map(([from, to]) =>
        `<button class="line" data-line="${from}" title="Ir a la línea ${from}">${from === to ? from : `${from}–${to}`}</button>`
    ).join(', ');
    const extra = ranges.length > MAX_LINES_SHOWN ? ` y ${ranges.length - MAX_LINES_SHOWN} más` : '';

    return `${lines.length === 1 ? 'línea' : 'líneas'} ${shown}${extra}`;
}

// ------------------------------------------------------------------ guardar

function collectChoices() {
    const choices = { prefixes: [], embeddedDatasets: [], parameters: [], libraries: [] };

    document.querySelectorAll('.row[data-kind]').forEach(row => {
        const check = row.querySelector('input[type="checkbox"]');

        if (!check || !check.checked) {
            return;
        }

        if (row.dataset.kind === 'library') {
            const lists = {};

            row.querySelectorAll('textarea[data-env]').forEach(textarea => {
                lists[textarea.dataset.env] = textarea.value
                    .split(/\r?\n/)
                    .map(line => line.trim())
                    .filter(line => line.length > 0);
            });

            choices.libraries.push({
                name: row.dataset.key,
                environment: row.dataset.environment,
                rawLines: JSON.parse(row.dataset.raw || '[]'),
                values: lists
            });
            return;
        }

        const values = {};

        row.querySelectorAll('input[data-env]').forEach(input => {
            values[input.dataset.env] = input.value.trim();
        });

        if (row.dataset.kind === 'prefix') {
            const action = row.querySelector('input[type="radio"]:checked');
            choices.prefixes.push({ prefix: row.dataset.key, action: action ? action.value : 'add', values });
        } else if (row.dataset.kind === 'embedded') {
            choices.embeddedDatasets.push({ dataset: row.dataset.key, values });
        } else if (row.dataset.kind === 'parameter') {
            choices.parameters.push({ parameter: row.dataset.key, values });
        }
    });

    return choices;
}

function describeChoices(choices) {
    const parts = [];

    choices.libraries.forEach(choice => parts.push(`agrega la librería ${choice.name}`));

    choices.prefixes.forEach(choice => {
        parts.push(`${choice.action === 'ignore' ? 'ignora' : 'agrega'} ${choice.prefix}`);
    });
    choices.embeddedDatasets.forEach(choice => parts.push(`agrega ${choice.dataset}`));
    choices.parameters.forEach(choice => parts.push(`agrega la regla ${choice.parameter}`));

    return parts;
}

function updateSummary() {
    const parts = describeChoices(collectChoices());
    const save = document.getElementById('save');

    save.disabled = parts.length === 0;
    save.textContent = parts.length === 0
        ? 'Guardar'
        : `Guardar ${parts.length} cambio${parts.length === 1 ? '' : 's'}`;
    document.getElementById('summary').textContent = parts.length === 0 ? 'Nada marcado.' : capitalize(parts.join(' · '));
}

function onSave() {
    const choices = collectChoices();

    if (describeChoices(choices).length === 0) {
        return;
    }

    setStatus('Guardando…');
    vscode.postMessage({ type: 'save', choices });
}

// ------------------------------------------------------------------ util

function capitalize(text) {
    return text.charAt(0).toUpperCase() + text.slice(1);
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
    element.textContent = text || '';
    element.classList.toggle('error', Boolean(isError));
}
