"use strict";

const VERSION_INITIAL = 0;
const VERSION_PEAK_BORKED = 1;
const VERSION_PEAK_FIXED = 2;
const VERSION_THREAD_TIMINGS = 3;
const BREAKDOWN_SUBKEY = "Minecraft - Breakdown";

//error handler
function showGlobalError(msg) {
	const box = document.getElementById("inputError");
	if (!box || !box.hidden) return;
	box.textContent = (T && T.scriptError || "Script error: ") + msg;
	box.hidden = false;
}
window.addEventListener("error", (ev) => showGlobalError(ev.message + " @" + ev.filename + ":" + ev.lineno));
window.addEventListener("unhandledrejection", (ev) => showGlobalError(String(ev.reason)));

function decodeHtmlEntities(s) {
	const el = document.createElement("textarea");
	el.innerHTML = s;
	return el.value;
}

function cloneTiming(t) {
	return new TimingResult(t.name, t.group, t.count, t.timeNs, t.violations,
		t.parentId, t.timerId, t.ticks, t.peakNs);
}

class TimingResult {
	constructor(name, group, count, timeNs, violations, parentId, timerId, ticks, peakNs) {
		this.name = name;
		this.group = group;
		this.count = count;
		this.timeNs = timeNs;
		this.violations = violations;
		this.parentId = parentId;
		this.timerId = timerId;
		this.ticks = ticks;
		this.peakNs = peakNs;
		this.children = [];
		this.selfRecord = false;
		this.mergedRecords = [];
	}

	add(other, recordId) {
		this.count += other.count;
		this.timeNs += other.timeNs;
		this.violations += other.violations;
		if (other.peakNs !== null) {
			this.peakNs = this.peakNs !== null ? Math.max(this.peakNs, other.peakNs) : other.peakNs;
		}
		this.ticks = null;
		this.mergedRecords.push(recordId);
	}
}

class ParserException extends Error {}

const Parser = {
	sortTimings(timings) {
		const arr = (Array.isArray(timings) ? timings.slice() : [...timings.values()])
			.sort((a, b) => b.timeNs - a.timeNs);
		for (const t of arr) t.children = this.sortTimings(t.children);
		return arr;
	},

	compressAndConnectChildren(records, parents) {
		const parentIndex = new Map();
		for (const [recordId, parent] of parents) {
			parentIndex.set(recordId, parent);
			for (const mergedId of parent.mergedRecords) parentIndex.set(mergedId, parent);
		}

		const compressedRecordIndex = new Map();
		const compressedRecords = new Map();

		for (const [recordId, root] of records) {
			let parentRecord = null;
			if (root.parentId !== null) {
				parentRecord = parentIndex.get(root.parentId) || null;
				if (parentRecord === null) continue;
			}
			const parentKey = parentRecord !== null ? parentRecord : null;

			if (!compressedRecordIndex.has(parentKey)) compressedRecordIndex.set(parentKey, new Map());
			const byName = compressedRecordIndex.get(parentKey);
			const existing = byName.get(root.name);
			if (existing === undefined) {
				byName.set(root.name, root);
				compressedRecords.set(recordId, root);
				if (parentRecord !== null) parentRecord.children.push(root);
			} else {
				existing.add(root, recordId);
			}
		}
		return compressedRecords;
	},

	buildTree(reportData) {
		const orphans = new Map();
		const parents = new Map();
		let group = "";
		let threadId = "";
		const groups = new Map();
		const groupTotals = new Map();

		let formatVersion = VERSION_INITIAL;
		const fv = reportData.match(/^# FormatVersion (\d+)$/mi);
		if (fv) formatVersion = parseInt(fv[1], 10);

		const recordRe = /^(.+?) Time: (\d+) Count: (\d+)(?: Avg: ([\d.]+))? Violations: (\d+)(?: RecordId: (\d+) ParentRecordId: (\d+|none) TimerId: (\d+)(?: Ticks: (\d+) Peak: (\d+))?)?$/;
		const pluginRe = /^Plugin: (.+) Event: (.+)$/;
		const taskRe = /^Task: (.+) Runnable: (.+)$/;
		const threadRe = /ThreadId: (\d+)$/;

		for (let rawLine of reportData.split("\n")) {
			const line = rawLine.replace(/[\r\n]+/g, "");
			if (line === "") continue;
			if (line[0] !== " ") {
				if (line[0] === "#") continue; //timings文档的信息栏
				group = line.trim();
				if (formatVersion >= VERSION_THREAD_TIMINGS) {
					const m = line.match(threadRe);
					threadId = m ? m[1].trim() : "";
				} else {
					threadId = "";
				}
				continue;
			}

			const m = line.match(recordRe);
			if (!m) continue;

			const [, timingNameRaw, timeNs, count, , violations, recordIdRaw, parentRaw, timerIdRaw, ticksRaw, peakRaw] = m;
			let timingName = timingNameRaw;
			let parentRecordIdStr = "none", recordId = "0", timerId = "0";
			let ticksActive = null, peakTime = null;
			if (recordIdRaw !== undefined) {
				recordId = recordIdRaw;
				parentRecordIdStr = parentRaw;
				timerId = timerIdRaw;
				if (ticksRaw !== undefined) {
					ticksActive = ticksRaw;
					peakTime = peakRaw;
					if (formatVersion < VERSION_PEAK_FIXED) peakTime = null;
				}
			}

			timingName = decodeHtmlEntities(timingName.trim());
			let overrideGroup = null;
			if (timingName.startsWith("** ")) {
				timingName = timingName.substring(3);
				overrideGroup = BREAKDOWN_SUBKEY;
			} else {
				let pm = timingName.match(pluginRe);
				if (pm) {
					overrideGroup = pm[1];
					timingName = "Event: " + pm[2];
				} else {
					pm = timingName.match(taskRe);
					if (pm) {
						overrideGroup = pm[1];
						timingName = "Task: " + pm[2];
					}
				}
			}

			const parentRecordId = parentRecordIdStr === "none" ? null : parseInt(parentRecordIdStr, 10);
			const key = threadId + ":" + recordId;
			const result = new TimingResult(
				timingName,
				overrideGroup !== null ? overrideGroup : group,
				parseInt(count, 10),
				parseInt(timeNs, 10),
				parseInt(violations, 10),
				parentRecordId !== null ? threadId + ":" + parentRecordId : null,
				parseInt(timerId, 10),
				ticksActive !== null && ticksActive !== undefined ? parseInt(ticksActive, 10) : null,
				peakTime !== null && peakTime !== undefined ? parseInt(peakTime, 10) : null
			);

			if (parentRecordId === null) parents.set(key, result);
			else orphans.set(key, result);

			if (!groups.has(result.group)) groups.set(result.group, new Map());
			const groupTimings = groups.get(result.group);
			if (groupTimings.has(result.name)) {
				groupTimings.get(result.name).add(result, key);
			} else {
				groupTimings.set(result.name, cloneTiming(result));
			}
			if (result.group !== BREAKDOWN_SUBKEY) {
				groupTotals.set(result.group, (groupTotals.get(result.group) || 0) + result.timeNs);
			}
		}

		let roots = null;
		if (orphans.size !== 0) {
			roots = new Map(this.compressAndConnectChildren(parents, new Map()));
			let currentParents = roots;
			while (true) {
				const newParents = this.compressAndConnectChildren(orphans, currentParents);
				for (const [recordId, newParent] of newParents) {
					orphans.delete(recordId);
					for (const mergedId of newParent.mergedRecords) orphans.delete(mergedId);
				}

				for (const [parentId, parent] of currentParents) {
					if (parent.children.length === 0) continue;
					const self = new TimingResult(
						"[self]", parent.group, parent.count, parent.timeNs, parent.violations,
						parentId, parent.timerId, parent.ticks, null
					);
					self.selfRecord = true;
					self.parentId = parentId;
					for (const child of parent.children) {
						self.timeNs -= child.timeNs;
						self.violations -= child.violations;
					}
					if (self.timeNs > 0) parent.children.push(self);
				}

				if (newParents.size === 0) break;
				currentParents = newParents;
			}
			roots = this.sortTimings(roots);
		}

		const sortedGroups = new Map();
		for (const [groupName, groupTimings] of groups) {
			sortedGroups.set(groupName, this.sortTimings(groupTimings));
		}
		const sortedTotals = new Map([...groupTotals.entries()].sort((a, b) => b[1] - a[1]));

		const st = reportData.match(/^Sample time (\d+) \(([\d.]+s)\)$/mi);
		if (!st) throw new ParserException("Sample time not found");
		const sampleTimeNs = parseInt(st[1], 10);

		let serverVersion = "unknown";
		let minecraftVersion = "unknown";
		const sv = reportData.match(/^# PocketMine-MP (.*)$/mi);
		if (sv) serverVersion = sv[1];
		const mv = reportData.match(/^# Version (.*)$/mi);
		if (mv) minecraftVersion = mv[1];

		let fullServerTick = null, serverTickUpdateCycle = null;
		let entityTicks = null, playerTicks = null;
		for (const timingGroup of sortedGroups.values()) {
			for (const ent of timingGroup) {
				switch (ent.name) {
					case "Full Server Tick": fullServerTick = fullServerTick || ent; break;
					case "Server Tick Update Cycle": serverTickUpdateCycle = serverTickUpdateCycle || ent; break;
					case "entityBaseTick":
					case "tickEntity":
					case "Entity Base Tick": entityTicks = entityTicks || ent; break;
					case "tickEntity - EntityPlayer":
					case "Entity Tick - Player": playerTicks = playerTicks || ent; break;
				}
				if (playerTicks === null && ent.name.startsWith("Entity Tick - Player")) playerTicks = ent;
			}
		}
		const numTicks = serverTickUpdateCycle ? serverTickUpdateCycle.count
			: (fullServerTick ? fullServerTick.count : 0);
		const activeTimeNs = fullServerTick ? fullServerTick.timeNs : (sortedTotals.get("Minecraft") || 0);
		const entityTickCount = entityTicks ? entityTicks.count : 0;
		const playerTickCount = playerTicks ? playerTicks.count : 0;

		if (activeTimeNs !== 0) sortedTotals.set("Minecraft", activeTimeNs);

		return {
			formatVersion,
			tree: roots,
			groups: sortedGroups,
			groupTotals: sortedTotals,
			serverVersion,
			minecraftVersion,
			sampleTimeNs,
			activeTimeNs,
			numTicks,
			entityTicks: entityTickCount,
			playerTicks: playerTickCount,
			getServerLoad() { return this.activeTimeNs / this.sampleTimeNs * 100; },
			getAverageTPS() {
				const desired = this.sampleTimeNs / 1e9 * 20;
				return this.numTicks / desired * 20;
			},
			getAverageEntities() { return this.entityTicks / this.numTicks; },
			getAveragePlayers() { return this.playerTicks / this.numTicks; }
		};
	}
};

function escapeHtml(s) {
	return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;").replace(/'/g, "&#039;");
}

function timeUnits(ns, precision = 2) {
	const units = [
		[86400e9, "d"], [3600e9, "h"], [60e9, "m"], [1e9, "s"], [1e6, "ms"], [1e3, "μs"]
	];
	for (const [factor, unit] of units) {
		if (ns >= factor) return fmt(ns / factor, precision) + " " + unit;
	}
	return fmt(ns, precision) + " ns";
}

function amountUnits(amount, dividedPrecision = 2, unitPrecision = 2) {
	const units = [[1e12, "T"], [1e9, "B"], [1e6, "M"], [1e3, "k"]];
	for (const [factor, unit] of units) {
		if (amount >= factor) return fmt(amount / factor, dividedPrecision) + unit;
	}
	return fmt(amount, unitPrecision);
}

function fmt(n, digits) { // PHP number_format
	return n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

function totalDescendants(t) {
	let total = t.children.length;
	for (const c of t.children) total += totalDescendants(c);
	return total;
}

function heatmapColor(amount, max) {
	if (!(max > 0)) return "";
	const percentage = amount / max;
	if (!Number.isFinite(percentage) || percentage < 0.1) return "";
	const hue = Math.max(0, 1 - percentage) * 60;
	return `hsl(${hue}, 90%, 70%)`;
}

let lastReportData = null; // 当前已渲染的报告原文(语言切换时用于重新渲染)

function buildRowHTML(t, numTicks, sample, total, depth, state) {
	state.i++;
	const isTreeTable = depth > 0 || t.children.length > 0;
	const hasTicks = numTicks > 0;
	const timesPerTick = hasTicks ? t.count / numTicks : 0;
	const avgPerTick = Math.round(t.timeNs / t.count * 1000) / 1000 * timesPerTick;
	const avgPerCount = t.timeNs / t.count;
	const avgPerCountStyle = "background-color: " + heatmapColor(avgPerCount, 50e6);
	const avgPerCountStr = timeUnits(avgPerCount);
	const countStr = amountUnits(t.count, 1, 0);

	let peakStyle = "", peakStr = "N/A";
	if (t.peakNs !== null) {
		peakStyle = "background-color: " + heatmapColor(t.peakNs, 50e6);
		peakStr = timeUnits(t.peakNs);
	}

	const timeStr = timeUnits(t.timeNs);
	const pctTotal = t.timeNs / (sample ? sample : total) * 100;
	const pctTotalStyle = "background-color: " + heatmapColor(pctTotal, 100);
	const pctTotalStr = fmt(pctTotal, 2) + "%";

	let baseName = escapeHtml(t.name);
	if (t.mergedRecords.length > 0) baseName += T.combined(t.mergedRecords.length + 1);
	const cleanedEventName = baseName
		.replace(/\\/g, "<wbr>\\")
		.replace(/\//g, "<wbr>/")
		.replace(/-&gt;/g, "<wbr>&#8209;&gt;")
		.replace(/::/g, "<wbr>::");

	let eventNameCell = `<span class="event-name">${cleanedEventName}</span>`;

	const hideBeyondDepth = 2;
	let hiddenElem = false, rowClasses = "";
	if (depth > hideBeyondDepth || pctTotal < 0.0003 || state.i > state.visibleRows) {
		hiddenElem = true;
		rowClasses = " hidden";
	} else {
		state.shown++;
	}
	let title = cleanedEventName.replace(/<[^>]+>/g, "");
	const children = t.children.length;

	if (isTreeTable) {
		const indentSize = depth;
		eventNameCell = `<span class="triangle-icon"><div></div></span>` + eventNameCell;
		if (children > 0) {
			const totalDescendents = totalDescendants(t);
			if (hiddenElem || depth >= hideBeyondDepth) {
				rowClasses += " hidden-children children-hidden-by-default";
			} else {
				rowClasses += " visible-children";
			}
			title = T.rowTitle(title, children, totalDescendents);
		} else {
			rowClasses += " no-children";
		}
		if (indentSize > 0) {
			eventNameCell = `<span class="indent" style="width: ${indentSize}em"></span>` + eventNameCell;
		}
	}

	const timesPerTickStr = hasTicks ? amountUnits(timesPerTick, 1, 1) : "N/A";
	const violationsStyle = "background-color: " + heatmapColor(t.violations, numTicks / (5 * 20));
	const violationsStr = amountUnits(t.violations, 1, 0);

	let html = `<tr class="event${rowClasses}" data-depth="${depth}" data-children="${children}"${hiddenElem ? ' data-init-hidden="1"' : ""}>` +
		`<td class="event-name-column" title="${title}">${eventNameCell}</td>` +
		`<td class="metrics-column" style="${pctTotalStyle}" title="${T.tipPct(timeStr, hasTicks ? timeUnits(avgPerTick) : "N/A")}">${pctTotalStr}</td>` +
		`<td class="metrics-column" style="${avgPerCountStyle}" title="${T.tipAvg}">${avgPerCountStr}</td>` +
		`<td class="metrics-column" style="${violationsStyle}" title="${T.tipViol}">${violationsStr}</td>` +
		`<td class="metrics-column" style="${peakStyle}" title="${T.tipPeak}">${peakStr}</td>` +
		`<td class="metrics-column" title="${T.tipPerTick}">${timesPerTickStr}</td>` +
		`<td class="metrics-column" title="${T.tipCount}">${countStr}</td>` +
		`</tr>`;

	for (const child of t.children) {
		html += buildRowHTML(child, numTicks, sample, total, depth + 1, state);
	}
	return html;
}

function buildTableHTML(timings, plugin, ptotal, numTicks, sample, total, visibleRows, ptotalHeatmapFactor) {
	const state = { i: 0, shown: 0, visibleRows };
	let rows = "";
	for (const t of timings) rows += buildRowHTML(t, numTicks, sample, total, 0, state);
	const hidden = state.i - state.shown;

	let titleInner = `<span>${escapeHtml(plugin)}</span>`;
	if (ptotal !== null && sample > 0) {
		const pct = ptotal / sample;
		const pctStyle = heatmapColor(pct, ptotalHeatmapFactor);
		titleInner += `<span> | ${T.total}${timeUnits(ptotal, 3)} | ${T.pct}` +
			`<span style="background-color: ${pctStyle}" class="highlighted-metric">${fmt(pct * 100, 2)}%</span></span>`;
	}
	let buttons = "";
	if (hidden > 0 && visibleRows === Number.MAX_SAFE_INTEGER) {
		buttons = `<span class="show-rest-span"><button class="show-hot-path">${T.expandHot}</button>` +
			`<button class="show_rest"><span class="expand-all-text">${T.expandAll}</span></button></span>`;
	}
	let footer = "";
	if (hidden > 0 && visibleRows !== Number.MAX_SAFE_INTEGER) {
		footer = `<tr class="show-rest-row"><td colspan="7" class="show_rest show-rest-text">${T.showMore(hidden)}</td></tr>`;
	}

	return `<div class="timings-table-border" data-hidden-rows="${hidden}" data-expanded="0">` +
		`<div class="title"><span>${titleInner}</span>${buttons}</div>` +
		`<div class="timings-table-scroll"><table class="timings-table"><tbody>` +
		`<tr><th class="event-name-column"><span class="event-name">${T.colEvent}</span></th>` +
		`<th class="metrics-column">${T.colPct}</th><th class="metrics-column">${T.colAvg}</th>` +
		`<th class="metrics-column">${T.colViol}</th><th class="metrics-column">${T.colPeak}</th>` +
		`<th class="metrics-column">${T.colPerTick}</th><th class="metrics-column">${T.colCount}</th></tr>` +
		rows + footer +
		`</tbody></table></div></div>`;
}

function rowDepth(row) {
	return parseInt(row.dataset.depth, 10);
}

function descendantsOf(row) {
	const depth = rowDepth(row);
	const out = [];
	for (let cur = row.nextElementSibling; cur && cur.classList.contains("event"); cur = cur.nextElementSibling) {
		if (rowDepth(cur) <= depth) break;
		out.push(cur);
	}
	return out;
}

function showChildren(row) {
	row.classList.remove("hidden-children");
	row.classList.add("visible-children");
	let depth = rowDepth(row);
	let children = parseInt(row.dataset.children, 10);
	for (const r of descendantsOf(row)) {
		if (rowDepth(r) === depth + 1) {
			if (children === 1) { // 只有一个子节点时自动展开
				children = parseInt(r.dataset.children, 10);
				depth++;
				if (r.classList.contains("hidden-children")) {
					r.classList.remove("hidden-children");
					r.classList.add("visible-children");
				}
			}
			r.classList.remove("hidden");
		}
	}
}

function hideChildren(row) {
	row.classList.remove("visible-children");
	row.classList.add("hidden-children");
	for (const r of descendantsOf(row)) {
		r.classList.add("hidden");
		if (r.classList.contains("visible-children")) {
			r.classList.remove("visible-children");
			r.classList.add("hidden-children");
		}
	}
}

function isExpandable(row) {
	return row.classList.contains("hidden-children") || row.classList.contains("visible-children");
}

function expandAll(border) {
	for (const r of border.querySelectorAll("tr.event")) {
		r.classList.remove("hidden");
		if (r.classList.contains("hidden-children")) {
			r.classList.remove("hidden-children");
			r.classList.add("visible-children");
		}
	}
	const hiddenRows = border.dataset.hiddenRows;
	border.dataset.expanded = "1";
	border.querySelectorAll(".show-rest-text").forEach((el) => { el.textContent = T.hideRows(hiddenRows); });
	border.querySelectorAll(".expand-all-text").forEach((el) => { el.textContent = T.collapseAll; });
}

function collapseAll(border) {
	for (const r of border.querySelectorAll("tr.event")) {
		const wasHidden = r.dataset.initHidden === "1";
		r.classList.toggle("hidden", wasHidden);
		if (parseInt(r.dataset.children, 10) > 0) {
			const collapsed = wasHidden || rowDepth(r) >= 2;
			r.classList.toggle("hidden-children", collapsed);
			r.classList.toggle("visible-children", !collapsed);
		}
	}
	const hiddenRows = border.dataset.hiddenRows;
	border.dataset.expanded = "0";
	border.querySelectorAll(".show-rest-text").forEach((el) => { el.textContent = T.showMore(hiddenRows); });
	border.querySelectorAll(".expand-all-text").forEach((el) => { el.textContent = T.expandAll; });
}

function showHotPath(border) {
	let depth = -1;
	for (let cur = border.querySelector("tr.event"); cur && cur.classList.contains("event"); cur = cur.nextElementSibling) {
		const d = rowDepth(cur);
		if (d > depth) {
			depth = d;
			if (cur.classList.contains("hidden-children")) showChildren(cur);
		}
	}
}

function bindTreeEvents(container) {
	container.addEventListener("click", (ev) => {
		const rest = ev.target.closest(".show_rest");
		if (rest) {
			const border = rest.closest(".timings-table-border");
			if (border.dataset.expanded === "1") collapseAll(border);
			else expandAll(border);
			return;
		}
		if (ev.target.closest(".show-hot-path")) {
			const border = ev.target.closest(".timings-table-border");
			showHotPath(border);
			return;
		}
		const row = ev.target.closest("tr.event");
		if (!row || !isExpandable(row)) return;
		if (row.classList.contains("hidden-children")) showChildren(row);
		else hideChildren(row);
	});

	container.addEventListener("mouseover", (ev) => {
		const row = ev.target.closest("tr.event");
		if (!row || !isExpandable(row)) return;
		const depth = rowDepth(row);
		for (const r of descendantsOf(row)) {
			r.classList.add(rowDepth(r) === depth + 1 ? "parent-hovered" : "grandparent-hovered");
		}
	});
	container.addEventListener("mouseout", (ev) => {
		const row = ev.target.closest("tr.event");
		if (!row || (ev.relatedTarget && row.contains(ev.relatedTarget))) return;
		for (const r of descendantsOf(row)) {
			r.classList.remove("parent-hovered", "grandparent-hovered");
		}
	});
}

function renderReport(reportData) {
	lastReportData = reportData;
	const report = Parser.buildTree(reportData);

	const meta = [];
	const row = (k, v) => `<tr><td class="metadataName">${k}</td><td>${v}</td></tr>`;
	meta.push(row(T.metaVersion, escapeHtml(report.serverVersion)));
	meta.push(row(T.metaSample, `${timeUnits(report.sampleTimeNs)} ${T.ticks(fmt(report.numTicks, 0))}`));
	meta.push(row(T.metaCpu, timeUnits(report.activeTimeNs)));
	if (report.numTicks > 0) {
		if (report.entityTicks > 0) meta.push(row(T.metaEntities, fmt(report.getAverageEntities(), 2)));
		if (report.playerTicks > 0) meta.push(row(T.metaPlayers, fmt(report.getAveragePlayers(), 2)));
		if (report.sampleTimeNs > 0) {
			const tps = report.getAverageTPS();
			const tpsHighlight = heatmapColor(10 - (tps - 10), 10);
			meta.push(row(T.metaTps, `<span class="highlighted-metric" style="background-color: ${tpsHighlight}">${fmt(tps, 2)}</span>`));
		}
	}
	meta.push(row(T.metaLoad, `<span class="highlighted-metric" style="background-color: ${heatmapColor(report.getServerLoad(), 100)}">${fmt(report.getServerLoad(), 2)}%</span>`));
	document.getElementById("metadata").innerHTML = `<table>${meta.join("")}</table>`;

	const recs = [];
	if (report.getServerLoad() < 95 && report.getAverageTPS() < 19) {
		recs.push(T.recLowTps);
	} else if (report.getAverageTPS() < 19) {
		recs.push(T.recOverloaded);
	}
	if (report.sampleTimeNs < 60e9) {
		recs.push(T.recShort);
	}
	document.getElementById("recommendations").innerHTML =
		recs.map((r) => `<span class="recommendation">${r}</span>`).join("");

	let html = "";
	if (report.tree !== null) {
		html += buildTableHTML(report.tree, T.treeTitle, report.groupTotals.get("Minecraft") ?? null,
			report.numTicks, report.sampleTimeNs, report.activeTimeNs, Number.MAX_SAFE_INTEGER, 1);
	}
	const tableOrder = ["Minecraft", BREAKDOWN_SUBKEY];
	for (const groupName of report.groupTotals.keys()) {
		if (!tableOrder.includes(groupName)) tableOrder.push(groupName);
	}
	for (const groupName of tableOrder) {
		if (!report.groups.has(groupName)) continue;
		let visibleRows = 5, loadHeatmapFactor = 0.06;
		if (groupName === "Minecraft") {
			visibleRows = 10;
			loadHeatmapFactor = 1.0;
		}
		let groupTitle = groupName;
		const groupTotal = report.groupTotals.has(groupName) ? report.groupTotals.get(groupName) : null;
		if (groupTotal === null) groupTitle += T.countedByOther;
		html += buildTableHTML(report.groups.get(groupName), groupTitle, groupTotal,
			report.numTicks, report.sampleTimeNs, report.activeTimeNs, visibleRows, loadHeatmapFactor);
	}
	const reports = document.getElementById("reports");
	reports.innerHTML = html;

	document.getElementById("input-panel").hidden = true;
	document.getElementById("report-panel").hidden = false;
	window.scrollTo(0, 0);
}

function showError(msg) {
	const box = document.getElementById("inputError");
	box.textContent = T.errorPrefix + msg + T.errorHint;
	box.hidden = false;
}

let pendingFile = null;

async function parseFromInput() {
	const errBox = document.getElementById("inputError");
	errBox.hidden = true;
	let data = "";
	try {
		if (!document.getElementById("pasteInput").value.trim() && pendingFile) {
			data = (await pendingFile.text()).trim();
			document.getElementById("pasteInput").value = data;
		} else {
			data = document.getElementById("pasteInput").value.trim();
		}
	} catch (e) {
		showError(T.fileReadError + e.message);
		return;
	}
	if (!data) {
		showError(T.emptyInput);
		return;
	}
	try {
		renderReport(data);
	} catch (e) {
		showError(e.message);
	}
}

document.getElementById("parseBtn").addEventListener("click", () => {
	parseFromInput();
});

document.getElementById("modePaste").addEventListener("change", () => {
	document.getElementById("pasteInput").hidden = false;
	document.getElementById("uploadInput").hidden = true;
});
document.getElementById("modeUpload").addEventListener("change", () => {
	document.getElementById("pasteInput").hidden = true;
	document.getElementById("uploadInput").hidden = false;
});

document.getElementById("reportFile").addEventListener("change", (ev) => {
	const file = ev.target.files[0];
	if (!file) return;
	pendingFile = file;
});

bindTreeEvents(document.getElementById("reports")); // 只绑定一次(容器为委托,重渲染无需重复绑定)

// 语言切换后:重新渲染当前报告(如果已有报告)
I18n.onChange = () => {
	if (lastReportData === null) return;
	try {
		renderReport(lastReportData);
	} catch (e) {
		showError(e.message);
	}
};
