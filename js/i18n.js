/*
 * Timings Viewer — 多语言支持 / Multi-language support
 *
 * - I18N: 各语言文案字典(zh / en)
 * - 页面上的静态文字通过 data-i18n / data-i18n-html / data-i18n-placeholder 绑定
 * - timings.js 通过全局 T 读取渲染文案,并在语言变化时通过 I18n.onChange 重新渲染
 * - 语言切换不持久化(不写 localStorage / cookie),默认跟随浏览器语言
 */
"use strict";

const I18N = {
	zh: {
		scriptError: "页面脚本错误: ",
		errorPrefix: "无法解析报告: ",
		errorHint: "\n\n请确认这是完整的 timings 输出(包含 \"# PocketMine-MP\" 头部与末尾的 \"Sample time\" 行)。",
		fileReadError: "读取文件失败: ",
		emptyInput: "输入内容为空:请先粘贴报告内容,或在\"选择文件\"模式下选择报告文件",

		intro: "在游戏、控制台或 RCON 中执行 <b>/timings paste</b>,<br>然后在此页面查看生成的链接。<br><br>或者将你的 timings 输出粘贴到下方。",
		modePasteLabel: "粘贴报告",
		modeUploadLabel: "上传文件",
		placeholder: "将 timings 报告粘贴到这里…",
		parseBtn: "解析报告",
		footerNote: "",

		total: "总时间: ",
		pct: "占比: ",
		expandHot: "展开热点路径",
		expandAll: "展开全部",
		collapseAll: "收起全部",
		showMore: (n) => `显示其余 ${n} 行`,
		hideRows: (n) => `收起 ${n} 行`,

		colEvent: "事件",
		colPct: "占总计",
		colAvg: "平均耗时",
		colViol: "违规次数",
		colPeak: "峰值耗时",
		colPerTick: "每tick次数",
		colCount: "次数",

		combined: (n) => ` (${n} 项合并)`,
		treeTitle: "Minecraft (树形视图)",
		countedByOther: " (由其他事件统计)",

		rowTitle: (name, children, total) => `${name} (${children} 个子事件,共 ${total} 个分支)`,
		tipPct: (total, perTick) => `占总采样时间的百分比(总耗时 ${total},每 tick ${perTick})`,
		tipAvg: "每次激活的平均耗时",
		tipViol: "因该事件导致超时的 tick 总数",
		tipPeak: "该事件单次激活的最长耗时",
		tipPerTick: "每tick的平均触发次数",
		tipCount: "总触发次数",

		metaVersion: "PocketMine-MP 版本",
		metaSample: "采样时长",
		metaCpu: "主线程 CPU 耗时",
		metaEntities: "平均实体数",
		metaPlayers: "平均玩家数",
		metaTps: "平均 TPS",
		metaLoad: "主线程负载",
		ticks: (n) => `(Ticks: ${n})`,

		recLowTps: "<b>注意:平均 TPS 低于 19,但服务器负载低于 95%。</b><br>" +
			"这说明有其他东西(并非服务器主线程)占用了 CPU:可能是 AsyncWorker 过载(插件调度了太多 AsyncTask 或任务耗时过长)、" +
			"网络活动过多,或机器上有其他进程在消耗 CPU。请检查整机 CPU 占用。",
		recOverloaded: "<b>服务器因过载而卡顿,在线玩家数可能已超出服务器承受能力。</b>",
		recShort: "<b>这份报告的采样时间太短,可能无法代表服务器的真实性能。</b><br>" +
			"Timings 至少应运行 1 分钟以收集有效数据。"
	},

	en: {
		scriptError: "Script error: ",
		errorPrefix: "Failed to parse report: ",
		errorHint: "\n\nPlease make sure this is a complete timings output (with the \"# PocketMine-MP\" header and the \"Sample time\" line at the end).",
		fileReadError: "Failed to read file: ",
		emptyInput: "Input is empty: paste a report or choose a report file in Upload File mode first",

		intro: "To use the Timings parser, please type <b>/timings paste</b> in game, console, or RCON.<br>" +
			"It will give you a link to view it on this page.<br><br>" +
			"Or paste your timings output below.",
		modePasteLabel: "Paste Report",
		modeUploadLabel: "Upload File",
		placeholder: "Paste your timings data here..",
		parseBtn: "Parse report",
		footerNote: "",

		total: "Total: ",
		pct: "Pct: ",
		expandHot: "Expand hot path",
		expandAll: "Expand all",
		collapseAll: "Collapse all",
		showMore: (n) => `Show ${n} more rows`,
		hideRows: (n) => `Hide ${n} rows`,

		colEvent: "Event",
		colPct: "% Total",
		colAvg: "Time ÷ Count",
		colViol: "Violations",
		colPeak: "Peak",
		colPerTick: "Count ÷ Ticks",
		colCount: "Count",

		combined: (n) => ` (${n} combined)`,
		treeTitle: "Minecraft (Tree View)",
		countedByOther: " (counted by other timings)",

		rowTitle: (name, children, total) => `${name} (${children} children, ${total} total descendants)`,
		tipPct: (total, perTick) => `% of the sample time spent (${total} total, ${perTick} per tick)`,
		tipAvg: "Average time per occurrence",
		tipViol: "Total number of ticks that took too long because of this event",
		tipPeak: "The longest time spent by this timer in a single activation",
		tipPerTick: "Average number of occurrences per server tick",
		tipCount: "Total number of occurrences",

		metaVersion: "PocketMine-MP Version",
		metaSample: "Sample time",
		metaCpu: "Main thread CPU time spent",
		metaEntities: "Average Entities",
		metaPlayers: "Average Players",
		metaTps: "Average TPS",
		metaLoad: "Main Thread Load",
		ticks: (n) => `(Ticks: ${n})`,

		recLowTps: "<b>Notice: Your AVG TPS is less than 19 but server load is less than 95.</b><br/>" +
			"This means that something (not the server's main thread) is hogging the CPU. " +
			"This might be because of overloaded AsyncWorkers (plugins scheduling too many AsyncTasks or AsyncTasks running for too long), " +
			"too much activity on the network, or something else might be running on the machine and hogging the CPU. " +
			"You should check the machine's overall CPU usage to see if anything else might be using a lot of CPU.",
		recOverloaded: "<b>Your server is lagging because it is overloaded. Your server may have more players online than it can handle.</b>",
		recShort: "<b>This report is very short. It may not be representative of your server's actual performance.</b><br/>" +
			"Timings should be run for at least 1 minute to gather useful data."
	}
};

let lang = "zh";
let T = I18N.zh;

const I18n = {
	onChange: null,

	setLang(code) {
		lang = I18N[code] ? code : "zh";
		T = I18N[lang];
		document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
		document.querySelectorAll("[data-i18n]").forEach((el) => {
			el.textContent = T[el.dataset.i18n];
		});
		document.querySelectorAll("[data-i18n-html]").forEach((el) => {
			el.innerHTML = T[el.dataset.i18nHtml];
		});
		document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
			el.placeholder = T[el.dataset.i18nPlaceholder];
		});
		const sel = document.getElementById("langSel");
		if (sel) sel.value = lang;
		if (typeof this.onChange === "function") this.onChange(lang);
	},

	/** 根据系统语言列表(navigator.languages 按用户偏好排序)选出第一个支持的语言 */
	detectLang() {
		const sys = (navigator.languages && navigator.languages.length)
			? Array.from(navigator.languages)
			: [navigator.language || ""];
		for (const raw of sys) {
			const code = String(raw).toLowerCase();
			if (code.startsWith("zh")) return "zh";
			if (code.startsWith("en")) return "en";
		}
		return "en";
	},

	init() {
		const sel = document.getElementById("langSel");
		if (sel) sel.addEventListener("change", (ev) => I18n.setLang(ev.target.value));
		I18n.setLang(I18n.detectLang());
	}
};

I18n.init();
