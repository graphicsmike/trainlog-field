/* Reporting Marks UI — re-integrated after 1.0.15 restart (slice A). */
(function () {
  "use strict";

  function escapeText(value) {
    return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function banner(message, kind) {
    if (window.trainLog && typeof window.trainLog.banner === "function") {
      window.trainLog.banner(message, kind);
      return;
    }
    var el = document.getElementById("banner") || document.getElementById("alert-banner");
    if (!el) {
      if (kind === "error") console.error(message);
      else console.log(message);
      return;
    }
    if (!message) {
      el.hidden = true;
      el.replaceChildren();
      el.className = "banner";
      return;
    }
    el.hidden = false;
    el.className = "banner" + (kind ? " is-" + kind : "");
    var msg = document.createElement("span");
    msg.className = "banner-text";
    msg.textContent = String(message);
    var dismiss = document.createElement("button");
    dismiss.type = "button";
    dismiss.className = "banner-dismiss";
    dismiss.setAttribute("aria-label", "Dismiss message");
    dismiss.textContent = "×";
    dismiss.addEventListener("click", function () {
      banner("");
    });
    el.replaceChildren(msg, dismiss);
  }

  async function api(path, options) {
    options = options || {};
    try {
      var response = await fetch(path, options);
      var text = await response.text();
      var data = {};
      try {
        data = text ? JSON.parse(text) : {};
      } catch (err) {
        data = { error: text || "Bad response." };
      }
      return { status: response.status, ok: response.ok, data: data };
    } catch (err) {
      return { status: 0, ok: false, data: { error: (err && err.message) || "Network error." } };
    }
  }

  let aarMarksBook = null;
  let aarMarksLoad = null;
  let aarMarksStatus = null;
  let aarMarksRemote = null;
  let aarMarksKind = "all";
  let aarMarksFilter = "all";
  let aarMarksClass = "all";
  let aarMarksCountry = "all";
  let aarLibraryByMark = null;
  let aarLibraryLoad = null;
  let aarMarksLetter = "all";
  let aarMarksPage = 1;
  let aarMarksPageSize = 80;
  let aarMarksPick = "";
  let aarMarksSearchTimer = 0;
  let aarMarksSearchSeq = 0;
  let aarSliceByMark = {};
  let aarSliceEdited = {};

  function aarEditedSet(book) {
    const set = {};
    (book && book.edited || []).forEach(function (mark) {
      set[String(mark || "").toUpperCase()] = true;
    });
    return set;
  }

  function invalidateAarMarks() {
    aarMarksBook = null;
    aarMarksLoad = null;
  }

  function acceptAarBook(data) {
    const book = data && data.book ? data.book : data;
    if (!book || !Array.isArray(book.marks)) throw new Error("bad book");
    aarMarksBook = book;
    if (data && data.status) aarMarksStatus = data.status;
    return book;
  }

  function paintAarUpdateButtons() {
    const getBtn = document.getElementById("aar-marks-get-update");
    const checkBtn = document.getElementById("aar-marks-check-updates");
    if (getBtn) {
      const ready = !!(aarMarksRemote && aarMarksRemote.update_available);
      getBtn.hidden = !ready;
      if (ready && aarMarksRemote.remote && aarMarksRemote.remote.version) {
        getBtn.textContent = "Get Update " + aarMarksRemote.remote.version;
      } else {
        getBtn.textContent = "Get Update";
      }
    }
    if (checkBtn && aarMarksStatus) {
      if (aarMarksStatus.source === "update") {
        checkBtn.title = "Marks from Updates " + (aarMarksStatus.version || "") + " — Pages check is optional";
      } else if (aarMarksStatus.version && aarMarksStatus.version !== "bundled") {
        checkBtn.title = "Shared book " + aarMarksStatus.version + " — check Marks Pages again";
      }
    }
  }

  async function refreshAarStatus() {
    const result = await api("/api/aar-marks/status", { method: "GET" });
    if (result.ok && result.data && result.data.status) {
      aarMarksStatus = result.data.status;
      paintAarUpdateButtons();
    }
  }

  async function checkAarMarksUpdates() {
    const checkBtn = document.getElementById("aar-marks-check-updates");
    if (checkBtn) checkBtn.disabled = true;
    banner("Checking Marks Pages (optional — key-code friends use Updates)…", "ok");
    const result = await api("/api/aar-marks/updates/check", { method: "POST" });
    if (checkBtn) checkBtn.disabled = false;
    if (!result.ok) {
      banner((result.data && result.data.error) || "Could not reach the Marks site.", "error");
      return;
    }
    aarMarksRemote = result.data;
    if (result.data.local) aarMarksStatus = result.data.local;
    paintAarUpdateButtons();
    if (result.data.update_available) {
      const ver = (result.data.remote && result.data.remote.version) || "";
      const count = (result.data.remote && result.data.remote.count) || 0;
      banner(
        "Marks update " + ver + " is ready" + (count ? " (" + Number(count).toLocaleString() + " marks)" : "") + ". Tap Get Update.",
        "ok"
      );
    } else {
      banner("Marks book is up to date" + (aarMarksStatus && aarMarksStatus.version ? " (" + aarMarksStatus.version + ")" : "") + ".", "ok");
    }
  }

  async function applyAarMarksUpdate() {
    const getBtn = document.getElementById("aar-marks-get-update");
    if (getBtn) getBtn.disabled = true;
    banner("Downloading the shared Marks book…", "ok");
    const result = await api("/api/aar-marks/updates/apply", { method: "POST" });
    if (getBtn) getBtn.disabled = false;
    if (!result.ok) {
      banner((result.data && result.data.error) || "Could not install the Marks update.", "error");
      return;
    }
    aarMarksRemote = null;
    if (result.data.status) aarMarksStatus = result.data.status;
    else aarMarksStatus = result.data;
    invalidateAarMarks();
    if (result.data.book) acceptAarBook(result.data);
    else await loadAarMarks();
    paintAarUpdateButtons();
    renderAarMarks();
    banner(
      "Marks book updated" + (aarMarksStatus && aarMarksStatus.version ? " to " + aarMarksStatus.version : "") + ".",
      "ok"
    );
  }

  function exportAarMarksBook() {
    // Direct download — names as stored, no title casing applied.
    const a = document.createElement("a");
    a.href = "/api/aar-marks/export-book";
    a.download = "aar-marks.csv";
    document.body.appendChild(a);
    a.click();
    a.remove();
    banner("Downloading aar-marks.csv…", "ok");
  }

  async function importAarMarksBookFile(file) {
    if (!file) return;
    const body = new FormData();
    body.append("file", file, file.name || "aar-marks.json");
    banner("Importing Marks list…", "ok");
    const result = await api("/api/aar-marks/import-book", { method: "POST", body: body, quiet: true });
    if (!result.ok) {
      banner((result.data && result.data.error) || "Could not import that Marks file.", "error");
      return;
    }
    aarMarksRemote = null;
    if (result.data.status) aarMarksStatus = result.data.status;
    else aarMarksStatus = result.data;
    invalidateAarMarks();
    if (result.data.book) acceptAarBook(result.data);
    else await loadAarMarks();
    paintAarUpdateButtons();
    renderAarMarks();
    banner(
      "Imported Marks list" +
        (aarMarksStatus && aarMarksStatus.count ? " (" + Number(aarMarksStatus.count).toLocaleString() + " marks)" : "") +
        ".",
      "ok"
    );
  }


  function loadAarMarks() {
    if (aarMarksBook) return Promise.resolve(aarMarksBook);
    if (!aarMarksLoad) {
      aarMarksLoad = fetch("/api/aar-marks").then(function (res) {
        if (!res.ok) throw new Error(String(res.status));
        return res.json();
      }).then(function (data) {
        const book = acceptAarBook(data);
        // Empty success means the field VFS lacked the shipped list — fall through to static/.
        if (!book.marks || !book.marks.length) throw new Error("empty book");
        return book;
      }).catch(function () {
        aarMarksBook = null;
        return fetch("static/reference/aar-marks.json").then(function (res) {
          if (!res.ok) throw new Error(String(res.status));
          return res.json();
        }).then(function (data) {
          if (data && !data.edited) data.edited = [];
          aarMarksBook = data;
          return data;
        });
      });
    }
    return aarMarksLoad;
  }

  const AAR_FLAG_OK = { "*": 1, "+": 1, ">": 1, "<": 1, "&": 1, "#": 1 };

  function aarFlagLabel(flag) {
    if (flag === ">") return "current >";
    if (flag === "<") return "previous <";
    if (flag === "&") return "retained &";
    if (flag === "#") return "retired #";
    if (flag === "+") return "reused +";
    if (flag === "*") return "reused *";
    return "";
  }

  function namesToEditText(names) {
    return (names || []).map(function (row) {
      const flag = row && row.f ? String(row.f) : "";
      const name = row && row.n ? String(row.n) : "";
      if (!name) return "";
      return (AAR_FLAG_OK[flag] ? flag : "") + name;
    }).filter(Boolean).join("\n");
  }

  function editTextToNames(text) {
    return String(text || "").split(/\r?\n/).map(function (line) {
      line = line.replace(/^\s+/, "").replace(/\s+$/, "");
      if (!line) return null;
      let flag = "";
      const ch = line.charAt(0);
      if (AAR_FLAG_OK[ch] && line.length > 1) {
        flag = ch;
        line = line.slice(1).replace(/^\s+/, "");
      }
      if (!line) return null;
      return { n: line, f: flag };
    }).filter(Boolean);
  }

  function setAarEditMode(on) {
    const fly = document.getElementById("aar-marks-fly");
    const panel = document.getElementById("aar-marks-edit-panel");
    const actions = document.getElementById("aar-marks-fly-actions");
    const names = document.getElementById("aar-marks-fly-names");
    const hint = document.querySelector("#aar-marks-fly .aar-marks-fly-hint");
    if (fly) fly.classList.toggle("is-editing", Boolean(on));
    if (panel) panel.hidden = !on;
    if (actions) actions.hidden = on || fly && fly.classList.contains("is-empty");
    if (names) names.hidden = Boolean(on);
    if (hint) hint.hidden = Boolean(on);
  }

  function aarMarksUsesDetailSwap() {
    return window.matchMedia("(max-width: 1024px)").matches || document.documentElement.classList.contains("is-field");
  }

  function aarMarkKind(mark) {
    const m = String(mark || "").toUpperCase();
    // AAR equipment suffixes are almost always 4+ characters (GATX, TTX).
    // Short marks like CSX stay in Railroad unless the user filters otherwise.
    if (m.length >= 4 && /X$/.test(m)) return "x";
    if (m.length >= 4 && /Z$/.test(m)) return "z";
    if (m.length >= 4 && /U$/.test(m)) return "u";
    return "rail";
  }

  function aarKindLabel(kind, shortLabel) {
    if (shortLabel) {
      return kind === "x" ? "Private X" : kind === "z" ? "Trailer Z" : kind === "u" ? "Container U" : "Railroad";
    }
    return kind === "x" ? "Private car (X)"
      : kind === "z" ? "Trailer (Z)"
      : kind === "u" ? "Container (U)"
      : "Railroad / equipment";
  }

  function aarEntryFlags(entry) {
    const names = entry && entry.n || [];
    const set = {};
    names.forEach(function (row) {
      const f = row && row.f ? String(row.f) : "";
      if (f) set[f] = true;
    });
    return {
      multi: names.length > 1,
      reused: !!(set["*"] || set["+"]),
      current: !!set[">"],
      previous: !!set["<"],
      retained: !!set["&"],
      retired: !!set["#"],
      class: entry && entry.c ? String(entry.c) : ""
    };
  }

  function aarCountryHit(entry, want) {
    if (!want || want === "all") return true;
    const parts = String((entry && entry.country) || "").split("/");
    for (let i = 0; i < parts.length; i += 1) {
      if (parts[i].trim() === want) return true;
    }
    return false;
  }

  function aarMilesLabel(raw) {
    const text = String(raw || "").trim();
    if (!text) return "";
    const value = Number(text);
    if (!isFinite(value)) return text + " miles";
    return value.toLocaleString() + " miles";
  }

  const AAR_US_NAMES = {
    AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California",
    CO: "Colorado", CT: "Connecticut", DE: "Delaware", DC: "District of Columbia",
    FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois",
    IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana",
    ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota",
    MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada",
    NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York",
    NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon",
    PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota",
    TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia",
    WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming"
  };
  const AAR_CA_NAMES = {
    AB: "Alberta", BC: "British Columbia", MB: "Manitoba", NB: "New Brunswick",
    NL: "Newfoundland and Labrador", NS: "Nova Scotia", NT: "Northwest Territories",
    NU: "Nunavut", ON: "Ontario", PE: "Prince Edward Island", QC: "Quebec",
    SK: "Saskatchewan", YT: "Yukon"
  };
  const AAR_MX_NAMES = {
    AG: "Aguascalientes", BJ: "Baja California", CH: "Chiapas", CI: "Chihuahua",
    CP: "Campeche", CU: "Coahuila", DF: "Mexico City", DG: "Durango", EM: "México",
    GJ: "Guanajuato", HG: "Hidalgo", MH: "Michoacán", MR: "Morelos", OA: "Oaxaca",
    PU: "Puebla", QA: "Querétaro", SL: "San Luis Potosí", TA: "Tabasco", TL: "Tlaxcala",
    TM: "Tamaulipas", VL: "Veracruz", YC: "Yucatán", ZT: "Zacatecas"
  };

  function aarPlaceBuckets(codes) {
    const buckets = { us: [], ca: [], mx: [], other: [] };
    (codes || []).forEach(function (code) {
      if (AAR_US_NAMES[code]) buckets.us.push(code);
      else if (AAR_CA_NAMES[code]) buckets.ca.push(code);
      else if (AAR_MX_NAMES[code]) buckets.mx.push(code);
      else if (code) buckets.other.push(code);
    });
    ["us", "ca", "mx", "other"].forEach(function (key) {
      buckets[key].sort(function (a, b) { return a < b ? -1 : a > b ? 1 : 0; });
    });
    return buckets;
  }

  function aarPlaceChips(codes, names) {
    const wrap = document.createElement("div");
    wrap.className = "aar-marks-states";
    codes.forEach(function (code) {
      const chip = document.createElement("span");
      chip.textContent = code;
      if (names[code]) chip.title = names[code];
      wrap.appendChild(chip);
    });
    return wrap;
  }

  function aarPlaceGroup(label, codes, names) {
    const group = document.createElement("section");
    group.className = "aar-place-group";
    const heading = document.createElement("p");
    heading.className = "aar-place-label";
    heading.textContent = label;
    group.appendChild(heading);
    group.appendChild(aarPlaceChips(codes, names));
    return group;
  }

  function loadAarLibraryIndex(mark) {
    if (window.trainLogField && mark) {
      return api("/api/library?mark=" + encodeURIComponent(mark), { method: "GET", quiet: true }).then(function (result) {
        const map = {};
        const list = (result && result.ok && result.data && Array.isArray(result.data.rows)) ? result.data.rows : [];
        list.forEach(function (row) {
          if (!row) return;
          const key = String(row.mark || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
          if (key) map[key] = [row];
        });
        return map;
      }).catch(function () {
        return {};
      });
    }
    if (aarLibraryByMark) return Promise.resolve(aarLibraryByMark);
    if (aarLibraryLoad) return aarLibraryLoad;
    aarLibraryLoad = api("/api/library", { method: "GET", quiet: true }).then(function (result) {
      const map = {};
      function remember(key, row) {
        if (!key || !row) return;
        const list = map[key] || (map[key] = []);
        if (list.some(function (item) { return item.id === row.id; })) return;
        list.push(row);
      }
      const list = (result && result.ok && result.data && Array.isArray(result.data.rows)) ? result.data.rows : [];
      list.forEach(function (row) {
        if (!row) return;
        remember(String(row.mark || "").toUpperCase().replace(/[^A-Z0-9]/g, ""), row);
        String(row.aliases || "").split(",").forEach(function (alias) {
          remember(String(alias || "").toUpperCase().replace(/[^A-Z0-9]/g, ""), row);
        });
      });
      aarLibraryByMark = map;
      return map;
    }).catch(function () {
      aarLibraryByMark = {};
      return aarLibraryByMark;
    });
    return aarLibraryLoad;
  }

  function aarTitleCaseName(raw) {
    const src = String(raw || "").trim();
    if (!src) return "";
    const small = {
      a: 1, an: 1, and: 1, as: 1, at: 1, by: 1, for: 1, from: 1, in: 1,
      into: 1, of: 1, on: 1, or: 1, the: 1, to: 1, with: 1
    };
    const special = {
      co: "Co", inc: "Inc", llc: "LLC", ltd: "Ltd", corp: "Corp",
      rr: "RR", rwy: "Rwy", ry: "Ry"
    };
    const upperSrc = src.toUpperCase();
    function keepMark(word) {
      const upper = word.toUpperCase();
      if (!/^[A-Z][A-Z0-9&]{0,5}$/.test(upper)) return false;
      // Parenthetical reporting marks: "(GATC) …", "(BN) …"
      if (upperSrc.indexOf("(" + upper + ")") !== -1) return true;
      if (/[0-9&]/.test(upper)) return true;
      if (upper.length >= 3 && /[XUZ]$/.test(upper)) return true;
      if (upperSrc.indexOf(upper + " (") === 0 || upperSrc.indexOf(upper + "(") === 0) return true;
      return false;
    }
    let wordIndex = 0;
    return src.replace(/[A-Za-z0-9&]+|[^A-Za-z0-9&]+/g, function (token) {
      if (!/[A-Za-z0-9]/.test(token)) return token;
      const lower = token.toLowerCase();
      if (keepMark(token)) {
        wordIndex += 1;
        return token.toUpperCase();
      }
      if (Object.prototype.hasOwnProperty.call(special, lower)) {
        wordIndex += 1;
        return special[lower];
      }
      let titled = lower.charAt(0).toUpperCase() + lower.slice(1);
      if (wordIndex > 0 && small[lower]) titled = lower;
      wordIndex += 1;
      return titled;
    });
  }

  function aarPrimaryName(entry) {
    const names = entry && entry.n || [];
    const plain = names.find(function (row) { return !row.f; });
    return (plain || names[0] || {}).n || "";
  }

  function aarQueryIsMark(query) {
    return /^[A-Z0-9&]{1,6}$/.test(String(query || "").trim().toUpperCase());
  }

  // Name hit: substring match, with a bonus when a word starts with the query
  // (so "UNI" matches "UNION PACIFIC", not only marks like UNI / MUNI).
  function aarNameHit(blob, q) {
    if (!q || !blob) return { hit: false, word: false };
    const at = blob.indexOf(q);
    if (at === -1) return { hit: false, word: false };
    const word = at === 0 || /[^A-Z0-9]/.test(blob.charAt(at - 1));
    return { hit: true, word: word };
  }

  function aarMarkLetter(mark) {
    const ch = String(mark || "").charAt(0).toUpperCase();
    return /[A-Z]/.test(ch) ? ch : "#";
  }

  function searchAarMarks(book, query, kind, filter, letter, classFilter, countryFilter) {
    const rows = book && book.marks || [];
    const q = String(query || "").trim().toUpperCase();
    const wantLetter = String(letter || "all").toUpperCase();
    const wantClass = String(classFilter || "all");
    const wantCountry = String(countryFilter || "all");
    const markQuery = aarQueryIsMark(q);
    const hits = [];
    rows.forEach(function (entry) {
      const mark = entry.m;
      const markKind = aarMarkKind(mark);
      if (kind !== "all" && markKind !== kind) return;
      if (wantLetter !== "ALL" && aarMarkLetter(mark) !== wantLetter) return;
      const flags = aarEntryFlags(entry);
      if (wantClass !== "all" && flags.class !== wantClass) return;
      if (!aarCountryHit(entry, wantCountry)) return;
      if (filter === "current" && !flags.current) return;
      if (filter === "previous" && !flags.previous) return;
      if (filter === "retained" && !flags.retained) return;
      if (filter === "retired" && !flags.retired) return;
      if (filter === "reused" && !flags.reused) return;
      if (filter === "multi" && !flags.multi) return;
      const names = entry.n || [];
      const blob = names.map(function (row) { return row.n; }).join(" ").toUpperCase();
      if (!q) {
        hits.push({ entry: entry, kind: markKind, rank: 9 });
        return;
      }
      const exact = mark === q;
      const prefix = mark.indexOf(q) === 0;
      const markHit = mark.indexOf(q) !== -1;
      const nameInfo = aarNameHit(blob, q);
      if (!markHit && !nameInfo.hit) return;
      let rank = 5;
      if (exact) rank = 0;
      else if (prefix) rank = 1;
      else if (markHit) rank = 2;
      else if (nameInfo.word) rank = markQuery ? 3 : 3;
      else if (blob.indexOf(q) === 0) rank = 4;
      else rank = 5;
      hits.push({ entry: entry, kind: markKind, rank: rank });
    });
    if (q) hits.sort(function (a, b) { return a.rank - b.rank || (a.entry.m < b.entry.m ? -1 : a.entry.m > b.entry.m ? 1 : 0); });
    else hits.sort(function (a, b) { return a.entry.m < b.entry.m ? -1 : a.entry.m > b.entry.m ? 1 : 0; });
    const limit = aarMarksPageSize || 80;
    const pages = Math.max(1, Math.ceil(hits.length / limit) || 1);
    const page = Math.min(Math.max(1, aarMarksPage || 1), pages);
    const start = (page - 1) * limit;
    const pageRows = hits.slice(start, start + limit);
    return {
      rows: pageRows,
      total: hits.length,
      page: page,
      pages: pages,
      from: pageRows.length ? start + 1 : 0,
      to: start + pageRows.length,
      more: page < pages,
      searching: !!q,
    };
  }

  function fillAarRoster(rosterEl, entry) {
    rosterEl.textContent = "";
    const miles = aarMilesLabel(entry.miles);
    const country = entry.country ? String(entry.country).trim() : "";
    const states = String(entry.states || "").split("/").map(function (part) {
      return part.trim();
    }).filter(Boolean);
    const dates = entry.dates ? String(entry.dates).trim() : "";
    const notes = entry.notes ? String(entry.notes).trim() : "";
    const places = aarPlaceBuckets(states);
    const grouped = places.us.length + places.ca.length + places.mx.length + places.other.length;
    if (!miles && !country && !grouped && !dates && !notes) {
      rosterEl.hidden = true;
      return;
    }
    rosterEl.hidden = false;
    if (miles || (country && !grouped)) {
      const facts = document.createElement("p");
      facts.className = "aar-marks-fly-facts";
      const bits = [];
      if (miles) bits.push(miles);
      if (country && !grouped) bits.push(country);
      facts.textContent = bits.join(" · ");
      rosterEl.appendChild(facts);
    }
    if (places.us.length) rosterEl.appendChild(aarPlaceGroup("United States", places.us, AAR_US_NAMES));
    if (places.ca.length) rosterEl.appendChild(aarPlaceGroup("Canada", places.ca, AAR_CA_NAMES));
    if (places.mx.length) rosterEl.appendChild(aarPlaceGroup("Mexico", places.mx, AAR_MX_NAMES));
    if (places.other.length) rosterEl.appendChild(aarPlaceGroup("Other", places.other, {}));
    if (dates) {
      const line = document.createElement("p");
      line.className = "aar-marks-fly-note";
      line.textContent = dates;
      rosterEl.appendChild(line);
    }
    if (notes) {
      const line = document.createElement("p");
      line.className = "aar-marks-fly-note";
      line.textContent = notes;
      rosterEl.appendChild(line);
    }
  }

  const AAR_LIB_STATUS = {
    listed: "Vetted (Mac)",
    verified: "Verified",
    check: "Check",
    "no AAR mark": "No AAR mark"
  };

  function aarLibraryMiles(value) {
    if (value === null || value === undefined || value === "") return "";
    const n = Number(value);
    if (!isFinite(n)) return "";
    return n.toLocaleString(undefined, { maximumFractionDigits: 2 }) + " miles";
  }

  function aarLibFact(dl, label, value) {
    if (value === null || value === undefined || String(value).trim() === "") return;
    const row = document.createElement("div");
    const dt = document.createElement("dt");
    dt.textContent = label;
    const dd = document.createElement("dd");
    dd.textContent = String(value);
    row.appendChild(dt);
    row.appendChild(dd);
    dl.appendChild(row);
  }

  function resetAarMapPanel() {
    const card = document.getElementById("aar-marks-fly-map");
    const host = document.getElementById("aar-marks-map-svg");
    const note = document.getElementById("aar-marks-map-note");
    const pick = document.getElementById("aar-marks-map-pick");
    if (card) card.hidden = true;
    if (host) host.textContent = "";
    if (note) note.textContent = "";
    if (pick) {
      pick.hidden = true;
      pick.textContent = "";
    }
  }

  function paintUsMap(host, codes) {
    if (!host) return;
    const tpl = document.getElementById("aar-us-map-source");
    host.textContent = "";
    if (!tpl || !tpl.content || !tpl.content.querySelector("svg")) {
      host.textContent = "The map did not load.";
      return;
    }
    host.appendChild(tpl.content.cloneNode(true));
    const on = {};
    codes.forEach(function (code) { on[code] = true; });
    host.querySelectorAll("[data-state]").forEach(function (path) {
      const code = path.getAttribute("data-state") || "";
      const titled = path.querySelector("title");
      const name = (titled && titled.textContent) || AAR_US_NAMES[code] || code;
      const listed = !!on[code];
      path.classList.toggle("is-on", listed);
      path.setAttribute("tabindex", "0");
      path.setAttribute("role", "button");
      path.setAttribute("aria-label", name + (listed ? ", on this railroad" : ", not listed"));
      path.setAttribute("aria-pressed", listed ? "true" : "false");
    });
  }

  function paintAarMap(entry) {
    const card = document.getElementById("aar-marks-fly-map");
    const note = document.getElementById("aar-marks-map-note");
    const pick = document.getElementById("aar-marks-map-pick");
    const host = document.getElementById("aar-marks-map-svg");
    if (!card) return;
    card.hidden = false;
    if (pick) {
      pick.hidden = true;
      pick.textContent = "";
    }
    const buckets = aarPlaceBuckets(String(entry.states || "").split("/").map(function (part) {
      return part.trim();
    }));
    if (!buckets.us.length) {
      if (host) host.textContent = "";
      if (note) note.textContent = "No United States states on this mark.";
      return;
    }
    if (note) {
      note.textContent = buckets.us.length + (buckets.us.length === 1 ? " state" : " states");
    }
    paintUsMap(host, buckets.us);
  }

  function resetAarLibraryPanel() {
    const libEl = document.getElementById("aar-marks-fly-library");
    if (!libEl) return;
    libEl.hidden = true;
    libEl.textContent = "";
  }

  function paintAarLibrary(libEl, mark, hits) {
    libEl.hidden = false;
    libEl.textContent = "";
    const kicker = document.createElement("p");
    kicker.className = "aar-marks-kicker";
    kicker.textContent = "Railroad Library";
    libEl.appendChild(kicker);
    if (!hits.length) {
      const empty = document.createElement("p");
      empty.className = "muted aar-lib-empty";
      empty.textContent = "This mark is not in the Railroad Library.";
      libEl.appendChild(empty);
      return;
    }
    hits.forEach(function (row) {
      const card = document.createElement("article");
      card.className = "aar-lib-card";
      const title = document.createElement("h3");
      title.textContent = row.name || row.mark || mark;
      card.appendChild(title);
      const facts = document.createElement("dl");
      facts.className = "aar-lib-facts";
      aarLibFact(facts, "Group", row.group);
      aarLibFact(facts, "Class", row.rr_class || row.class);
      aarLibFact(facts, "Operation", row.operation);
      aarLibFact(facts, "Region", row.region);
      aarLibFact(facts, "States", row.states);
      aarLibFact(facts, "Time zone", row.time_zone);
      aarLibFact(facts, "Track miles", aarLibraryMiles(row.miles));
      if (row.timetables) aarLibFact(facts, "Timetables", "Yes");
      aarLibFact(facts, "Other marks", row.aliases);
      aarLibFact(facts, "Mark status", AAR_LIB_STATUS[row.mark_status] || row.mark_status);
      aarLibFact(facts, "Notes", row.notes);
      if (row.on_menu) aarLibFact(facts, "Menu", "On the Railroad menu");
      card.appendChild(facts);
      const link = document.createElement("button");
      link.type = "button";
      link.className = "aar-text-link aar-lib-open";
      link.setAttribute("data-aar-lib", row.id || "");
      link.setAttribute("data-aar-lib-mark", mark);
      link.textContent = "Open in Railroad Library";
      card.appendChild(link);
      libEl.appendChild(card);
    });
  }

  function clearAarFly() {
    const fly = document.getElementById("aar-marks-fly");
    const markEl = document.getElementById("aar-marks-fly-mark");
    const kindEl = document.getElementById("aar-marks-fly-kind");
    const rosterEl = document.getElementById("aar-marks-fly-roster");
    const list = document.getElementById("aar-marks-fly-names");
    aarMarksPick = "";
    if (fly) fly.classList.add("is-empty");
    if (markEl) markEl.textContent = "—";
    if (kindEl) kindEl.textContent = "Tap a row to read every name for that mark.";
    if (rosterEl) {
      rosterEl.hidden = true;
      rosterEl.textContent = "";
    }
    if (list) list.textContent = "";
    resetAarLibraryPanel();
    resetAarMapPanel();
    document.querySelectorAll(".aar-marks-row.is-on").forEach(function (btn) {
      btn.classList.remove("is-on");
    });
    const dialog = document.getElementById("aar-marks");
    if (dialog) dialog.classList.remove("is-phone-detail");
    const back = document.getElementById("aar-marks-back");
    if (back) back.hidden = true;
  }

  // openDetail: true only on an explicit row tap. Typing must never hide the search box.
  function showAarMark(entry, openDetail) {
    const fly = document.getElementById("aar-marks-fly");
    const markEl = document.getElementById("aar-marks-fly-mark");
    const kindEl = document.getElementById("aar-marks-fly-kind");
    const rosterEl = document.getElementById("aar-marks-fly-roster");
    const list = document.getElementById("aar-marks-fly-names");
    const actions = document.getElementById("aar-marks-fly-actions");
    const restoreBtn = document.getElementById("aar-marks-restore");
    if (!fly || !entry) return;
    aarMarksPick = entry.m;
    fly.classList.remove("is-empty");
    setAarEditMode(false);
    markEl.textContent = entry.m;
    const edited = (aarMarksBook && aarEditedSet(aarMarksBook)[entry.m]) || aarSliceEdited[entry.m];
    let kindText = aarKindLabel(aarMarkKind(entry.m));
    if (entry.c) kindText += " · Class " + entry.c;
    if (edited) kindText += " · edited on this Mac";
    kindEl.textContent = kindText;
    if (rosterEl) fillAarRoster(rosterEl, entry);
    const libEl = document.getElementById("aar-marks-fly-library");
    if (libEl) {
      resetAarLibraryPanel();
      const key = String(entry.m || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
      loadAarLibraryIndex(entry.m).then(function (map) {
        if (aarMarksPick !== entry.m) return;
        paintAarLibrary(libEl, entry.m, (map && map[key]) || []);
      });
    }
    paintAarMap(entry);
    list.textContent = "";
    const seen = {};
    (entry.n || []).forEach(function (row) {
      const key = String(row.n || "").toUpperCase();
      if (!key || seen[key]) return;
      seen[key] = true;
      const li = document.createElement("li");
      if (row.f) {
        const flag = document.createElement("span");
        flag.className = "aar-flag";
        flag.textContent = aarFlagLabel(row.f) || row.f;
        li.appendChild(flag);
      }
      const name = document.createElement("span");
      name.className = "aar-name";
      name.textContent = String(row.n || "");
      li.appendChild(name);
      list.appendChild(li);
    });
    if (actions) actions.hidden = false;
    if (restoreBtn) restoreBtn.hidden = !edited;
    document.querySelectorAll(".aar-marks-row").forEach(function (btn) {
      btn.classList.toggle("is-on", btn.getAttribute("data-aar-mark") === entry.m);
    });
    const dialog = document.getElementById("aar-marks");
    if (openDetail && dialog && aarMarksUsesDetailSwap() && !dialog.classList.contains("is-expanded")) {
      dialog.classList.add("is-phone-detail");
      const back = document.getElementById("aar-marks-back");
      if (back) back.hidden = false;
    }
  }


  let aarAdding = false;

  function markGuessFromSearch() {
    const qEl = document.getElementById("aar-marks-q");
    const typed = String((qEl && qEl.value) || "").trim();
    if (!typed) return "";
    // Typed a mark (no spaces): prefill Add so they don't retype it.
    // Typed a railroad name (has spaces): leave Mark blank — they can still type it.
    if (/\s/.test(typed)) return "";
    const compact = typed.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
    if (compact && compact.length <= 12) return compact;
    return "";
  }

  function setAarAddMode(on, seedMark) {
    aarAdding = Boolean(on);
    const panel = document.getElementById("aar-marks-add-panel");
    const body = document.querySelector("#aar-marks .aar-marks-body");
    const tools = document.querySelector("#aar-marks .aar-marks-tools");
    if (panel) panel.hidden = !aarAdding;
    if (body) body.hidden = aarAdding;
    if (tools) tools.hidden = aarAdding;
    if (aarAdding) {
      setAarEditMode(false);
      clearAarFly();
      const markEl = document.getElementById("aar-marks-add-mark");
      const namesEl = document.getElementById("aar-marks-add-names");
      const seed = String(seedMark || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
      if (markEl) markEl.value = seed;
      if (namesEl) namesEl.value = "";
      if (seed && namesEl) namesEl.focus();
      else if (markEl) markEl.focus();
    }
  }


  function syncAarFilterChips() {
    document.querySelectorAll("#aar-marks [data-aar-filter]").forEach(function (btn) {
      btn.classList.toggle("is-on", (btn.getAttribute("data-aar-filter") || "all") === aarMarksFilter);
    });
    document.querySelectorAll("#aar-marks [data-aar-class]").forEach(function (btn) {
      btn.classList.toggle("is-on", (btn.getAttribute("data-aar-class") || "all") === aarMarksClass);
    });
    document.querySelectorAll("#aar-marks [data-aar-country]").forEach(function (btn) {
      btn.classList.toggle("is-on", (btn.getAttribute("data-aar-country") || "all") === aarMarksCountry);
    });
    document.querySelectorAll("#aar-marks [data-aar-kind]").forEach(function (btn) {
      btn.classList.toggle("is-on", (btn.getAttribute("data-aar-kind") || "all") === aarMarksKind);
    });
    document.querySelectorAll("#aar-marks [data-aar-letter]").forEach(function (btn) {
      btn.classList.toggle("is-on", (btn.getAttribute("data-aar-letter") || "all") === aarMarksLetter);
    });
  }

  function openAarAddMark() {
    setAarAddMode(true, markGuessFromSearch());
  }

  async function saveAarAddMark() {
    const markEl = document.getElementById("aar-marks-add-mark");
    const namesEl = document.getElementById("aar-marks-add-names");
    const mark = String((markEl && markEl.value) || "").trim().toUpperCase();
    const names = editTextToNames(namesEl && namesEl.value);
    if (!mark) {
      banner("Type a reporting mark first.", "error");
      if (markEl) markEl.focus();
      return;
    }
    if (!names.length) {
      banner("Add at least one name.", "error");
      if (namesEl) namesEl.focus();
      return;
    }
    const result = await api("/api/aar-marks/mark", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mark: mark, names: names }),
      quiet: true,
    });
    if (!result.ok) {
      banner((result.data && result.data.error) || "Could not save that mark.", "error");
      return;
    }
    invalidateAarMarks();
    acceptAarBook(result.data);
    setAarAddMode(false);
    aarMarksPick = mark;
    aarMarksLetter = "all";
    aarMarksKind = "all";
    aarMarksFilter = "all";
    aarMarksClass = "all";
    aarMarksCountry = "all";
    aarMarksPage = 1;
    syncAarFilterChips();
    const qEl = document.getElementById("aar-marks-q");
    if (qEl) qEl.value = mark;
    banner(mark + " added.", "ok");
    renderAarMarks();
    const hit = (aarMarksBook.marks || []).find(function (row) { return row.m === mark; });
    if (hit) showAarMark(hit, true);
  }

  function openAarMarkEditor() {
    if (!aarMarksPick) return;
    const entry = (aarSliceByMark && aarSliceByMark[aarMarksPick]) ||
      (aarMarksBook && (aarMarksBook.marks || []).find(function (row) { return row.m === aarMarksPick; }));
    if (!entry) return;
    const box = document.getElementById("aar-marks-edit-names");
    if (box) box.value = namesToEditText(entry.n);
    setAarEditMode(true);
    if (box) box.focus();
  }

  async function saveAarMarkEditor() {
    if (!aarMarksPick) return;
    const box = document.getElementById("aar-marks-edit-names");
    const names = editTextToNames(box && box.value);
    if (!names.length) {
      banner("Add at least one name.", "error");
      if (box) box.focus();
      return;
    }
    const result = await api("/api/aar-marks/mark", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mark: aarMarksPick, names: names }),
      quiet: true,
    });
    if (!result.ok) {
      banner((result.data && result.data.error) || "Could not save that mark.", "error");
      return;
    }
    invalidateAarMarks();
    acceptAarBook(result.data);
    setAarEditMode(false);
    banner(aarMarksPick + " updated.", "ok");
    renderAarMarks();
  }

  async function restoreAarMarkEditor() {
    if (!aarMarksPick) return;
    const sure = await window.askConfirm({
      title: "Restore " + aarMarksPick + "?",
      message: "Puts this mark back to the list as issued on this Mac.",
      ok: "Restore",
    });
    if (!sure) return;
    const result = await api("/api/aar-marks/mark/restore", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mark: aarMarksPick }),
      quiet: true,
    });
    if (!result.ok) {
      banner((result.data && result.data.error) || "Could not restore that mark.", "error");
      return;
    }
    invalidateAarMarks();
    acceptAarBook(result.data);
    setAarEditMode(false);
    banner(aarMarksPick + " restored.", "ok");
    renderAarMarks();
  }

  function renderAarMarks() {
    const list = document.getElementById("aar-marks-list");
    const title = document.getElementById("aar-marks-title");
    const pager = document.getElementById("aar-marks-pager");
    const qEl = document.getElementById("aar-marks-q");
    if (!list) return;
    const seq = ++aarMarksSearchSeq;
    const queryNow = qEl ? qEl.value : "";
    const source = window.trainLogField
      ? fetch("/api/aar-marks?" + new URLSearchParams({
          slice: "1",
          q: queryNow,
          page: String(aarMarksPage || 1),
          limit: String(aarMarksPageSize || 80),
          kind: aarMarksKind || "all",
          filter: aarMarksFilter || "all",
          letter: aarMarksLetter || "all",
          class: aarMarksClass || "all",
          country: aarMarksCountry || "all"
        }).toString()).then(function (res) {
          if (!res.ok) throw new Error(String(res.status));
          return res.json();
        }).then(function (data) {
          aarSliceByMark = {};
          aarSliceEdited = {};
          (data.edited || []).forEach(function (mark) {
            aarSliceEdited[String(mark || "").toUpperCase()] = true;
          });
          const rows = data.rows || [];
          rows.forEach(function (entry) {
            if (entry && entry.m) aarSliceByMark[entry.m] = entry;
          });
          return {
            book: { marks: rows, edited: data.edited || [] },
            found: {
              rows: rows.map(function (entry) {
                return { entry: entry, kind: aarMarkKind(entry.m) };
              }),
              total: data.total || 0,
              page: data.page || 1,
              pages: data.pages || 1,
              from: data.from || 0,
              to: data.to || 0,
              searching: !!data.searching
            }
          };
        })
      : loadAarMarks().then(function (book) {
          const liveQuery = qEl ? qEl.value : queryNow;
          return {
            book: book,
            found: searchAarMarks(book, liveQuery, aarMarksKind, aarMarksFilter, aarMarksLetter, aarMarksClass, aarMarksCountry)
          };
        });
    source.then(function (packed) {
      const book = packed.book;
      const found = packed.found;
      if (seq !== aarMarksSearchSeq) return;
      aarMarksPage = found.page;
      if (title) {
        if (!found.total) {
          title.textContent = found.searching ? "No matches" : "";
        } else if (found.pages > 1) {
          title.textContent = found.from.toLocaleString() + "–" + found.to.toLocaleString() + " of " + found.total.toLocaleString() +
            (found.searching ? " matches" : " marks") + " · page " + found.page + " of " + found.pages;
        } else if (found.searching) {
          title.textContent = found.total + (found.total === 1 ? " match" : " matches");
        } else {
          let label = found.total.toLocaleString() + " marks";
          if (aarMarksStatus && aarMarksStatus.source === "update") {
            label += " · Updates" + (aarMarksStatus.version ? " " + aarMarksStatus.version : "");
          } else if (aarMarksStatus && aarMarksStatus.source === "imported") {
            label += " · imported" + (aarMarksStatus.version && aarMarksStatus.version !== "imported" ? " " + aarMarksStatus.version : "");
          } else if (aarMarksStatus && aarMarksStatus.version && aarMarksStatus.version !== "bundled") {
            label += " · book " + aarMarksStatus.version;
          } else if (aarMarksStatus && aarMarksStatus.source === "bundled") {
            label += " · bundled";
          }
          if (aarMarksStatus && aarMarksStatus.edited) {
            label += " · " + aarMarksStatus.edited + " local edit" + (aarMarksStatus.edited === 1 ? "" : "s");
          }
          title.textContent = label;
        }
      }
      if (pager) {
        pager.hidden = found.pages <= 1;
        const prev = pager.querySelector('[data-aar-page="prev"]');
        const next = pager.querySelector('[data-aar-page="next"]');
        if (prev) prev.disabled = found.page <= 1;
        if (next) next.disabled = found.page >= found.pages;
      }
      if (!found.rows.length) {
        list.innerHTML = '<p class="muted aar-marks-empty">' +
          (found.searching ? "Nothing in this mark list matches." : "The reporting mark list did not load.") +
          "</p>";
        // Keep the search tools visible — never jump to detail while filtering.
        if (aarMarksPick) {
          aarMarksPick = "";
          const fly = document.getElementById("aar-marks-fly");
          const markEl = document.getElementById("aar-marks-fly-mark");
          const kindEl = document.getElementById("aar-marks-fly-kind");
          const names = document.getElementById("aar-marks-fly-names");
          if (fly) fly.classList.add("is-empty");
          if (markEl) markEl.textContent = "—";
          if (kindEl) kindEl.textContent = "Tap a row to read every name for that mark.";
          if (names) names.textContent = "";
          resetAarLibraryPanel();
          resetAarMapPanel();
          setAarEditMode(false);
          const act = document.getElementById("aar-marks-fly-actions");
          if (act) act.hidden = true;
        }
        return;
      }
      const head = '<div class="aar-marks-head" aria-hidden="true"><span>Mark</span><span>Name</span></div>';
      const rows = found.rows.map(function (hit) {
        const entry = hit.entry;
        const on = entry.m === aarMarksPick ? " is-on" : "";
        const flags = aarEntryFlags(entry);
        const extras = (entry.n || []).length > 1 ? " · " + entry.n.length + " names" : "";
        const reused = flags.reused ? " · reused" : "";
        const edited = aarEditedSet(book)[entry.m] ? " · edited" : "";
        return '<button type="button" class="aar-marks-row' + on + '" role="option" data-aar-mark="' + escapeText(entry.m) + '">' +
          '<span class="aar-marks-mark">' + escapeText(entry.m) + "</span>" +
          '<span class="aar-marks-name">' + escapeText(aarPrimaryName(entry)) +
          '<span class="aar-marks-meta">' + escapeText(aarKindLabel(hit.kind, true)) + extras + reused + edited + "</span></span>" +
          "</button>";
      }).join("");
      list.innerHTML = head + rows;
      const wrap = list.closest(".aar-marks-list-wrap");
      if (wrap) wrap.scrollTop = 0;
      // Typing only refreshes the list. Detail opens on an explicit row tap.
      if (aarMarksPick) {
        const keep = found.rows.find(function (hit) { return hit.entry.m === aarMarksPick; });
        if (keep) showAarMark(keep.entry, false);
        else {
          aarMarksPick = "";
          const fly = document.getElementById("aar-marks-fly");
          const markEl = document.getElementById("aar-marks-fly-mark");
          const kindEl = document.getElementById("aar-marks-fly-kind");
          const names = document.getElementById("aar-marks-fly-names");
          if (fly) fly.classList.add("is-empty");
          if (markEl) markEl.textContent = "—";
          if (kindEl) kindEl.textContent = "Tap a row to read every name for that mark.";
          if (names) names.textContent = "";
          resetAarLibraryPanel();
          resetAarMapPanel();
          setAarEditMode(false);
          const act = document.getElementById("aar-marks-fly-actions");
          if (act) act.hidden = true;
          document.querySelectorAll(".aar-marks-row.is-on").forEach(function (btn) {
            btn.classList.remove("is-on");
          });
        }
      }
    }, function () {
      if (seq !== aarMarksSearchSeq) return;
      list.innerHTML = '<p class="muted aar-marks-empty">The reporting mark list did not load.</p>';
    });
  }

  function queueAarMarksSearch() {
    window.clearTimeout(aarMarksSearchTimer);
    aarMarksSearchTimer = window.setTimeout(function () {
      aarMarksPage = 1;
      renderAarMarks();
    }, 180);
  }

  function describeMapState(code) {
    const pick = document.getElementById("aar-marks-map-pick");
    if (!pick) return;
    const name = AAR_US_NAMES[code] || code;
    const path = document.querySelector('#aar-marks-map-svg [data-state="' + code + '"]');
    const listed = path && path.classList.contains("is-on");
    pick.hidden = false;
    pick.textContent = name + (listed ? " · on this railroad" : " · not listed");
  }

  function toggleAarMarksSize() {
    const dialog = document.getElementById("aar-marks");
    const btn = document.getElementById("aar-marks-expand");
    if (!dialog || !btn) return;
    const on = !dialog.classList.contains("is-expanded");
    dialog.classList.toggle("is-expanded", on);
    if (on) {
      dialog.classList.remove("is-phone-detail");
      const back = document.getElementById("aar-marks-back");
      if (back) back.hidden = true;
    }
    btn.textContent = on ? "Shrink" : "Expand";
    btn.setAttribute("aria-pressed", on ? "true" : "false");
    if (on) {
      const fly = document.getElementById("aar-marks-fly");
      window.requestAnimationFrame(function () {
        if (fly && fly.scrollIntoView) fly.scrollIntoView({ block: "nearest" });
      });
    }
  }

  function openAarMarks(seed) {
    const dialog = document.getElementById("aar-marks");
    if (!dialog || typeof dialog.showModal !== "function") return;
    const qEl = document.getElementById("aar-marks-q");
    if (seed && qEl) qEl.value = String(seed).toUpperCase();
    dialog.classList.remove("is-phone-detail");
    const back = document.getElementById("aar-marks-back");
    if (back) back.hidden = true;
    refreshAarStatus();
    renderAarMarks();
    if (!dialog.open) dialog.showModal();
    if (qEl) qEl.focus();
  }

  document.addEventListener("click", function (event) {
    const btn = event.target && event.target.closest && event.target.closest("#aar-marks-expand");
    if (!btn) return;
    event.preventDefault();
    toggleAarMarksSize();
  });

  document.addEventListener("click", function (event) {
    const libBtn = event.target.closest && event.target.closest("#aar-marks [data-aar-lib]");
    if (!libBtn) return;
    const mark = libBtn.getAttribute("data-aar-lib-mark") || aarMarksPick;
    const id = libBtn.getAttribute("data-aar-lib") || "";
    if (window.trainLogLibrary && window.trainLogLibrary.openMark) {
      window.trainLogLibrary.openMark(mark, id);
    }
  });

  document.addEventListener("click", function (event) {
    const state = event.target.closest && event.target.closest("#aar-marks-map-svg [data-state]");
    if (!state) return;
    describeMapState(state.getAttribute("data-state") || "");
  });

  document.addEventListener("keydown", function (event) {
    const state = event.target && event.target.closest && event.target.closest("#aar-marks-map-svg [data-state]");
    if (!state || (event.key !== "Enter" && event.key !== " ")) return;
    event.preventDefault();
    describeMapState(state.getAttribute("data-state") || "");
  });

  document.addEventListener("click", function (event) {
    if (!event.target || event.target.id !== "aar-marks-back") return;
    const dialog = document.getElementById("aar-marks");
    if (dialog) dialog.classList.remove("is-phone-detail");
    event.target.hidden = true;
    const qEl = document.getElementById("aar-marks-q");
    if (qEl) qEl.focus();
  });

  document.addEventListener("click", function (event) {
    const opener = event.target.closest && event.target.closest("[data-aar-marks]");
    if (!opener) return;
    openAarMarks();
  });

  document.addEventListener("click", function (event) {
    const kind = event.target.closest && event.target.closest("#aar-marks [data-aar-kind]");
    if (!kind) return;
    aarMarksKind = kind.getAttribute("data-aar-kind") || "all";
    document.querySelectorAll("#aar-marks [data-aar-kind]").forEach(function (btn) {
      btn.classList.toggle("is-on", btn === kind);
    });
    aarMarksPage = 1;
    renderAarMarks();
  });

  function setAarMarksLetter(letter) {
    aarMarksLetter = String(letter || "all").toLowerCase() === "all" ? "all" : String(letter || "all").charAt(0).toUpperCase();
    document.querySelectorAll("#aar-marks [data-aar-letter]").forEach(function (btn) {
      btn.classList.toggle("is-on", (btn.getAttribute("data-aar-letter") || "") === aarMarksLetter);
    });
    const select = document.getElementById("aar-marks-letter");
    if (select) select.value = aarMarksLetter;
    aarMarksPage = 1;
    renderAarMarks();
  }

  document.addEventListener("click", function (event) {
    const filter = event.target.closest && event.target.closest("#aar-marks [data-aar-filter]");
    if (!filter) return;
    aarMarksFilter = filter.getAttribute("data-aar-filter") || "all";
    document.querySelectorAll("#aar-marks [data-aar-filter]").forEach(function (btn) {
      btn.classList.toggle("is-on", btn === filter);
    });
    aarMarksPage = 1;
    renderAarMarks();
  });

  document.addEventListener("click", function (event) {
    const chip = event.target.closest && event.target.closest("#aar-marks [data-aar-class]");
    if (!chip) return;
    aarMarksClass = chip.getAttribute("data-aar-class") || "all";
    document.querySelectorAll("#aar-marks [data-aar-class]").forEach(function (btn) {
      btn.classList.toggle("is-on", btn === chip);
    });
    aarMarksPage = 1;
    renderAarMarks();
  });

  document.addEventListener("click", function (event) {
    const chip = event.target.closest && event.target.closest("#aar-marks [data-aar-country]");
    if (!chip) return;
    aarMarksCountry = chip.getAttribute("data-aar-country") || "all";
    document.querySelectorAll("#aar-marks [data-aar-country]").forEach(function (btn) {
      btn.classList.toggle("is-on", btn === chip);
    });
    aarMarksPage = 1;
    renderAarMarks();
  });

  document.addEventListener("click", function (event) {
    const letter = event.target.closest && event.target.closest("#aar-marks [data-aar-letter]");
    if (!letter) return;
    setAarMarksLetter(letter.getAttribute("data-aar-letter") || "all");
  });

  document.addEventListener("change", function (event) {
    if (!event.target || event.target.id !== "aar-marks-letter") return;
    setAarMarksLetter(event.target.value || "all");
  });

  document.addEventListener("input", function (event) {
    if (!event.target || event.target.id !== "aar-marks-q") return;
    // Never open detail while typing — only refresh the filtered list.
    const dialog = document.getElementById("aar-marks");
    if (dialog) dialog.classList.remove("is-phone-detail");
    const back = document.getElementById("aar-marks-back");
    if (back) back.hidden = true;
    queueAarMarksSearch();
  });

  document.addEventListener("keydown", function (event) {
    if (!event.target || event.target.id !== "aar-marks-q") return;
    if (event.key !== "Enter") return;
    // Enter searches; do not submit the dialog form / close it.
    event.preventDefault();
    window.clearTimeout(aarMarksSearchTimer);
    aarMarksPage = 1;
    renderAarMarks();
  });

  document.addEventListener("click", function (event) {
    const pageBtn = event.target.closest && event.target.closest("#aar-marks [data-aar-page]");
    if (pageBtn) {
      const dir = pageBtn.getAttribute("data-aar-page");
      if (dir === "prev") aarMarksPage = Math.max(1, (aarMarksPage || 1) - 1);
      else if (dir === "next") aarMarksPage = (aarMarksPage || 1) + 1;
      renderAarMarks();
      return;
    }
  });

  document.addEventListener("click", function (event) {
    const row = event.target.closest && event.target.closest(".aar-marks-row[data-aar-mark]");
    if (!row) return;
    const mark = row.getAttribute("data-aar-mark");
    if (window.trainLogField) {
      const hit = aarSliceByMark[mark];
      if (hit) showAarMark(hit, true);
      return;
    }
    loadAarMarks().then(function (book) {
      const hit = (book.marks || []).find(function (entry) { return entry.m === mark; });
      if (hit) showAarMark(hit, true);
    });
  });

  document.addEventListener("click", function (event) {
    if (!event.target) return;
    if (event.target.id === "aar-marks-edit") {
      openAarMarkEditor();
      return;
    }
    if (event.target.id === "aar-marks-edit-cancel") {
      setAarEditMode(false);
      return;
    }
    if (event.target.id === "aar-marks-edit-save") {
      saveAarMarkEditor();
      return;
    }
    if (event.target.id === "aar-marks-restore") {
      restoreAarMarkEditor();
      return;
    }
    if (event.target.id === "aar-marks-check-updates") {
      checkAarMarksUpdates();
      return;
    }
    if (event.target.id === "aar-marks-get-update") {
      applyAarMarksUpdate();
      return;
    }
    if (event.target.id === "aar-marks-export-book") {
      exportAarMarksBook();
      return;
    }
    if (event.target.id === "aar-marks-import-book") {
      const fileEl = document.getElementById("aar-marks-import-file");
      if (fileEl) fileEl.click();
      return;
    }
    if (event.target.id === "aar-marks-add") {
      openAarAddMark();
      return;
    }
    if (event.target.id === "aar-marks-add-cancel") {
      setAarAddMode(false);
      return;
    }
    if (event.target.id === "aar-marks-add-save") {
      saveAarAddMark();
    }
  });

  const aarDialog = document.getElementById("aar-marks");
  if (aarDialog) {
    aarDialog.addEventListener("close", function () {
      aarDialog.classList.remove("is-phone-detail");
      const back = document.getElementById("aar-marks-back");
      if (back) back.hidden = true;
      setAarEditMode(false);
      setAarAddMode(false);
      window.clearTimeout(aarMarksSearchTimer);
    });
  }

  if (/(?:\?|&)marks=1(?:&|$)/.test(location.search)) {
    setTimeout(function () { openAarMarks(); }, 200);
  }

  const aarImportFile = document.getElementById("aar-marks-import-file");
  if (aarImportFile) {
    aarImportFile.addEventListener("change", function () {
      const file = aarImportFile.files && aarImportFile.files[0];
      aarImportFile.value = "";
      importAarMarksBookFile(file);
    });
  }

  window.trainLogAarReady = true;
})();
