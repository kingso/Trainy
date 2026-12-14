/** UI controller — manages all HTML overlay panels */

export class UIController {
  constructor() {
    // Clock
    this.clockEl = document.getElementById("clock");
    this.trainCountEl = document.getElementById("train-count");
    this.liveBadge = document.getElementById("live-badge");

    // Show Trains toggle
    this.showTrainsBtn = document.getElementById("show-trains-toggle");
    this.showTrains = false; // default off
    this.showTrainsBtn.addEventListener("click", () => {
      this.showTrains = !this.showTrains;
      this.showTrainsBtn.classList.toggle("active", this.showTrains);
      this._updateFilterDisabled();
      this._emit("showTrainsChange", this.showTrains);
    });

    // Search
    this.searchInput = document.getElementById("search-input");
    this.searchResults = document.getElementById("search-results");
    this.stations = [];

    // Filters
    this.filterPanel = document.getElementById("filter-panel");
    this.filterPanel.classList.add("disabled");
    this.filterList = document.getElementById("filter-list");
    this.operatorFilter = null; // null = show all

    // Collapse toggle
    document.getElementById("filter-toggle").addEventListener("click", () => {
      this.filterPanel.classList.toggle("open");
      this.filterList.classList.toggle("collapsed");
    });

    // Detail panel
    this.detailPanel = document.getElementById("detail-panel");
    this.detailContent = document.getElementById("detail-content");
    this.detailClose = document.getElementById("detail-close");

    // Station panel
    this.stationPanel = document.getElementById("station-panel");
    this.stationContent = document.getElementById("station-content");
    this.stationClose = document.getElementById("station-close");

    // Time controls
    this.timeSlider = document.getElementById("time-slider");
    this.timeDisplay = document.getElementById("time-display");
    this.timePlayBtn = document.getElementById("time-play");
    this.timeSpeedSelect = document.getElementById("time-speed");
    this.timeLiveBtn = document.getElementById("time-live");

    this.isLive = true;
    this.isPlaying = false;
    this.timeSpeed = 60;
    this.simTimeMinutes = this._currentMinutes();

    this._callbacks = {};
    this._setupEvents();
  }

  on(event, callback) {
    if (!this._callbacks[event]) this._callbacks[event] = [];
    this._callbacks[event].push(callback);
  }

  _emit(event, data) {
    for (const cb of this._callbacks[event] ?? []) cb(data);
  }

  // ── Setup ──────────────────────────────────

  _setupEvents() {
    // Close panels
    this.detailClose.addEventListener("click", () => this.hideDetail());
    this.stationClose.addEventListener("click", () => this.hideStation());

    // Search
    this.searchInput.addEventListener("input", () => this._onSearchInput());
    this.searchInput.addEventListener("focus", () => this._onSearchInput());
    document.addEventListener("click", (e) => {
      if (!e.target.closest("#search-panel")) this.searchResults.innerHTML = "";
    });

    // Time controls
    this.timePlayBtn.addEventListener("click", () => this._togglePlay());
    this.timeLiveBtn.addEventListener("click", () => this._goLive());
    this.timeSlider.addEventListener("input", () => {
      this.isLive = false;
      this.timeLiveBtn.classList.add("active");
      this.simTimeMinutes = Number(this.timeSlider.value);
      this._updateTimeDisplay();
      this._updateLiveBadge();
      this._emit("timeChange", this.simTimeMinutes);
    });
    this.timeSpeedSelect.addEventListener("change", () => {
      this.timeSpeed = Number(this.timeSpeedSelect.value);
    });
  }

  setStations(stations) {
    this.stations = stations;
  }

  setupFilters(operators) {
    // Preserve existing checked state when list is rebuilt
    const prevState = new Map();
    for (const cb of this.filterList.querySelectorAll("input[type=checkbox]")) {
      prevState.set(cb.dataset.operator, cb.checked);
    }

    this.filterList.innerHTML = "";

    // Select All toggle
    const selectAllLabel = document.createElement("label");
    selectAllLabel.className = "select-all";
    const selectAllCb = document.createElement("input");
    selectAllCb.type = "checkbox";
    selectAllCb.checked = true;
    selectAllCb.id = "filter-select-all";
    selectAllLabel.appendChild(selectAllCb);
    selectAllLabel.appendChild(document.createTextNode(" Select All"));
    this.filterList.appendChild(selectAllLabel);

    selectAllCb.addEventListener("change", () => {
      const checked = selectAllCb.checked;
      for (const cb of this.filterList.querySelectorAll("input[type=checkbox]:not(#filter-select-all)")) {
        cb.checked = checked;
      }
      this._onFilterChange();
    });

    for (const op of operators) {
      const label = document.createElement("label");
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = prevState.has(op.code) ? prevState.get(op.code) : true;
      checkbox.dataset.operator = op.code;

      const dot = document.createElement("span");
      dot.className = "operator-dot";
      dot.style.backgroundColor = op.color;

      label.appendChild(checkbox);
      label.appendChild(dot);
      label.appendChild(document.createTextNode(` ${op.name}`));
      this.filterList.appendChild(label);

      checkbox.addEventListener("change", () => this._onFilterChange());
    }

    this._onFilterChange();
    this._updateFilterDisabled();
  }

  _updateFilterDisabled() {
    const disabled = !this.showTrains;
    for (const cb of this.filterList.querySelectorAll("input[type=checkbox]")) {
      cb.disabled = disabled;
    }
    this.filterPanel.classList.toggle("disabled", disabled);
  }

  _onFilterChange() {
    const checkboxes = this.filterList.querySelectorAll("input[type=checkbox]:not(#filter-select-all)");
    const all = Array.from(checkboxes).every((cb) => cb.checked);
    const selectAllCb = document.getElementById("filter-select-all");
    if (selectAllCb) selectAllCb.checked = all;
    if (all) {
      this.operatorFilter = null;
    } else {
      this.operatorFilter = new Set();
      for (const cb of checkboxes) {
        if (cb.checked) this.operatorFilter.add(cb.dataset.operator);
      }
    }
    this._emit("filterChange", this.operatorFilter);
  }

  // ── Search ─────────────────────────────────

  _onSearchInput() {
    const query = this.searchInput.value.trim().toLowerCase();
    this.searchResults.innerHTML = "";

    if (query.length < 1) return;

    const matches = this.stations.filter(
      (s) =>
        s.name.toLowerCase().includes(query) ||
        s.crs.toLowerCase().includes(query)
    ).slice(0, 10);

    for (const stn of matches) {
      const li = document.createElement("li");
      li.innerHTML = `<span class="crs">${stn.crs}</span>${stn.name}`;
      li.addEventListener("click", () => {
        this.searchResults.innerHTML = "";
        this.searchInput.value = "";
        this._emit("stationSelect", stn);
      });
      this.searchResults.appendChild(li);
    }
  }

  // ── Time ───────────────────────────────────

  _togglePlay() {
    this.isPlaying = !this.isPlaying;
    this.timePlayBtn.textContent = this.isPlaying ? "⏸" : "▶";
    if (this.isPlaying && this.isLive) {
      this.isLive = false;
      this.timeLiveBtn.classList.add("active");
    }
  }

  _goLive() {
    this.isLive = true;
    this.isPlaying = false;
    this.timePlayBtn.textContent = "▶";
    this.timeLiveBtn.classList.remove("active");
    this.simTimeMinutes = this._currentMinutes();
    this.timeSlider.value = this.simTimeMinutes;
    this._updateTimeDisplay();
    this._updateLiveBadge();
    this._emit("timeChange", null); // null = live
  }

  advanceTime(dtSeconds) {
    if (this.isLive) {
      this.simTimeMinutes = this._currentMinutes();
      this.timeSlider.value = this.simTimeMinutes;
    } else if (this.isPlaying) {
      this.simTimeMinutes += (dtSeconds * this.timeSpeed) / 60;
      if (this.simTimeMinutes > 1440) this.simTimeMinutes = 0;
      this.timeSlider.value = Math.round(this.simTimeMinutes);
    }
    this._updateTimeDisplay();
  }

  getTimeMinutes() {
    return this.isLive ? null : Math.round(this.simTimeMinutes);
  }

  _updateTimeDisplay() {
    const mins = Math.round(this.simTimeMinutes);
    const h = Math.floor(mins / 60) % 24;
    const m = mins % 60;
    this.timeDisplay.textContent =
      `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  }

  // ── Clock & count ──────────────────────────

  updateClock() {
    const now = new Date();
    this.clockEl.textContent = now.toLocaleTimeString("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  }

  updateTrainCount(count) {
    this.trainCountEl.textContent = `${count} active services`;
  }

  // ── Train Detail Panel ─────────────────────

  async showTrainDetail(serviceId) {
    try {
      const resp = await fetch(`/api/services/${encodeURIComponent(serviceId)}`);
      if (!resp.ok) return;
      const service = await resp.json();

      this._emit("journeySelect", service);

      let html = `
        <div class="detail-header">${this._escapeHtml(service.origin)} → ${this._escapeHtml(service.destination)}</div>
        <div class="detail-sub">${this._escapeHtml(service.headcode)}</div>
        <div class="detail-operator" style="background:${this._operatorColor(service.operator)}">${this._escapeHtml(service.operatorName)}</div>
        <ol class="calling-points">
      `;

      for (const cp of service.callingPoints) {
        const time = cp.scheduledDeparture ?? cp.scheduledArrival ?? "";
        const delayHtml = cp.delayMins > 0
          ? `<span class="delay">+${cp.delayMins}</span>`
          : `<span class="on-time">On time</span>`;
        html += `<li><span class="time">${this._escapeHtml(time)}</span>${this._escapeHtml(cp.stationName)} ${delayHtml}</li>`;
      }

      html += "</ol>";
      this.detailContent.innerHTML = html;
      this.detailPanel.classList.remove("hidden");
    } catch {
      // ignore fetch errors
    }
  }

  hideDetail() {
    this.detailPanel.classList.add("hidden");
    this._emit("journeyDeselect");
  }

  // ── Station Departure Board ────────────────

  async showStationBoard(crs, stationName) {
    try {
      const time = this.getTimeMinutes();
      const url = time !== null
        ? `/api/stations/${encodeURIComponent(crs)}/departures?time=${time}`
        : `/api/stations/${encodeURIComponent(crs)}/departures`;
      const resp = await fetch(url);
      if (!resp.ok) return;
      const departures = await resp.json();

      let html = `<div class="departure-board">
        <h2>${this._escapeHtml(stationName)}</h2>
        <div class="board-cols"><span>Time</span><span>Destination</span><span>Status</span></div>`;

      if (departures.length === 0) {
        html += `<p style="color:#555;font-size:13px;padding:14px 18px">No departures in the next 90 minutes</p>`;
      }

      for (const dep of departures) {
        const statusClass = dep.status;
        const statusText = dep.status === "delayed"
          ? `Exp ${dep.expectedTime}`
          : dep.status === "on-time" ? "On time" : "Cancelled";
        html += `
          <div class="departure-row" data-service="${this._escapeHtml(dep.serviceId)}">
            <span class="dep-time">${this._escapeHtml(dep.scheduledTime)}</span>
            <span class="dep-dest">${this._escapeHtml(dep.destination)}</span>
            <span class="dep-status ${statusClass}">${statusText}</span>
          </div>`;
      }

      html += "</div>";
      this.stationContent.innerHTML = html;
      this.stationPanel.classList.remove("hidden");

      // Click a departure row → show train detail
      for (const row of this.stationContent.querySelectorAll(".departure-row")) {
        row.style.cursor = "pointer";
        row.addEventListener("click", () => {
          const sid = row.dataset.service;
          if (sid) this.showTrainDetail(sid);
        });
      }
    } catch {
      // ignore
    }
  }

  hideStation() {
    this.stationPanel.classList.add("hidden");
  }

  // ── Helpers ────────────────────────────────

  _updateLiveBadge() {
    if (this.liveBadge) {
      this.liveBadge.classList.toggle("hidden", !this.isLive);
    }
  }

  _currentMinutes() {
    const now = new Date();
    return now.getHours() * 60 + now.getMinutes();
  }

  _operatorColor(code) {
    const colors = {
      TfW: "#e4002b",
      GW: "#0a493e",
      XC: "#660f21",
    };
    return colors[code] ?? "#00ffcc";
  }

  _escapeHtml(str) {
    const div = document.createElement("div");
    div.textContent = str;
    return div.innerHTML;
  }
}
