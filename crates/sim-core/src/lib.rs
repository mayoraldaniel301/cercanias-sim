use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use wasm_bindgen::prelude::*;

pub mod movement;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum TimeBand {
    EarlyMorning, // 05:30 - 07:00
    MorningPeak,  // 07:00 - 09:30
    MiddayValley, // 09:30 - 17:30
    EveningPeak,  // 17:30 - 20:30
    Night,        // 20:30 - 24:00
}

impl TimeBand {
    pub fn from_minutes(minutes_since_midnight: u32) -> Self {
        match minutes_since_midnight {
            0..=419 => TimeBand::EarlyMorning,
            420..=569 => TimeBand::MorningPeak,
            570..=1049 => TimeBand::MiddayValley,
            1050..=1229 => TimeBand::EveningPeak,
            _ => TimeBand::Night,
        }
    }

    pub fn demand_multiplier(self) -> f32 {
        match self {
            TimeBand::EarlyMorning => 0.45,
            TimeBand::MorningPeak => 1.65,
            TimeBand::MiddayValley => 0.85,
            TimeBand::EveningPeak => 1.50,
            TimeBand::Night => 0.40,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Station {
    pub id: String,
    pub name: String,
    pub lat: f64,
    pub lon: f64,
    pub is_hub: bool,
    pub tunnel_group: Option<String>,
    pub platform_capacity: u32,
    pub waiting_passengers: u32,
    pub base_demand_per_min: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LineDef {
    pub id: String,
    pub short_name: String,
    pub color: String,
    pub station_ids: Vec<String>,
}

fn default_line_length() -> f32 {
    35000.0
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Train {
    pub id: String,
    pub line_id: String,
    pub line_short: String,
    pub series: String,
    pub capacity: u32,
    pub passengers: u32,
    pub speed_kmh: f32,
    pub departure_minute: u32,
    pub active: bool,
    pub route_station_ids: Vec<String>,
    pub current_station_idx: usize,
    pub progress_to_next: f32,
    pub dwell_remaining_sec: u32,
    pub delay_sec: i32,
    pub lat: f64,
    pub lon: f64,
    #[serde(default)]
    pub reversed: bool,
    #[serde(default = "default_line_length")]
    pub line_length_m: f32,
    #[serde(default)]
    pub dwell_frac: f32,
    #[serde(default)]
    pub route_poly_meters: Vec<f32>,
    #[serde(default)]
    pub poly_total_meters: f32,
    #[serde(default)]
    pub curve_bucket_kmh: Vec<f32>,
}

pub struct Rng {
    state: u64,
}

impl Rng {
    pub fn new(seed: u64) -> Self {
        Self {
            state: if seed == 0 { 0x9E3779B97F4A7C15 } else { seed },
        }
    }

    pub fn next_u64(&mut self) -> u64 {
        let mut x = self.state;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.state = x;
        x
    }

    pub fn next_f32(&mut self) -> f32 {
        (self.next_u64() >> 40) as f32 / ((1u64 << 24) as f32)
    }
}

#[wasm_bindgen]
pub struct Simulation {
    tick_count: u64,
    sim_seconds: u32,
    sim_seconds_frac: f32,
    rng: Rng,
    stations: Vec<Station>,
    station_demand_acc: Vec<f32>,
    station_index: HashMap<String, usize>,
    line_index: HashMap<String, usize>,
    lines: Vec<LineDef>,
    trains: Vec<Train>,
    total_boarded: u64,
    punctuality_pct: f32,
    satisfaction_pct: f32,
    incident_punctuality_penalty: f32,
    incident_satisfaction_delta: f32,
    cost_eur: i64,
    incidents_resolved: u32,
    trains_buffer: Vec<f32>,
}

#[wasm_bindgen]
impl Simulation {
    #[wasm_bindgen(constructor)]
    pub fn new(seed: u64, start_minute: u32) -> Self {
        Self {
            tick_count: 0,
            sim_seconds: start_minute * 60,
            sim_seconds_frac: 0.0,
            rng: Rng::new(seed),
            stations: Vec::new(),
            station_demand_acc: Vec::new(),
            station_index: HashMap::new(),
            line_index: HashMap::new(),
            lines: Vec::new(),
            trains: Vec::new(),
            total_boarded: 0,
            punctuality_pct: 98.0,
            satisfaction_pct: 90.0,
            incident_punctuality_penalty: 0.0,
            incident_satisfaction_delta: 0.0,
            cost_eur: 0,
            incidents_resolved: 0,
            trains_buffer: Vec::new(),
        }
    }

    pub fn trains_buffer_ptr(&self) -> *const f32 {
        self.trains_buffer.as_ptr()
    }

    pub fn trains_buffer_len(&self) -> usize {
        self.trains_buffer.len()
    }

    pub fn punctuality_pct(&self) -> f32 {
        self.punctuality_pct
    }

    pub fn satisfaction_pct(&self) -> f32 {
        self.satisfaction_pct
    }

    fn sync_trains_buffer(&mut self) {
        self.trains_buffer.clear();
        for t in &self.trains {
            let occ = if t.capacity > 0 { t.passengers as f32 / t.capacity as f32 } else { 0.0 };
            let status = if !t.active { 0.0 } else if t.dwell_remaining_sec > 0 { 1.0 } else { 2.0 };
            let speed = if t.dwell_remaining_sec > 0 || !t.active { 0.0 } else { t.speed_kmh };
            let mut heading: f32 = 0.0;
            if t.route_station_ids.len() >= 2 {
                let cur_idx = t.current_station_idx.min(t.route_station_ids.len() - 1);
                let next_idx = (cur_idx + 1).min(t.route_station_ids.len() - 1);
                if let (Some(&i1), Some(&i2)) = (
                    self.station_index.get(&t.route_station_ids[cur_idx]),
                    self.station_index.get(&t.route_station_ids[next_idx]),
                ) {
                    let dy = self.stations[i2].lat - self.stations[i1].lat;
                    let dx = self.stations[i2].lon - self.stations[i1].lon;
                    if dx.abs() > 1e-9 || dy.abs() > 1e-9 {
                        heading = dy.atan2(dx) as f32;
                    }
                }
            }
            let l_idx = self.line_index.get(&t.line_short).copied().unwrap_or(0);
            let route_frac = if t.route_poly_meters.len() == t.route_station_ids.len()
                && t.route_station_ids.len() >= 2
                && t.poly_total_meters > 0.0
            {
                let cur_idx = t.current_station_idx.min(t.route_station_ids.len() - 1);
                let next_idx = (cur_idx + 1).min(t.route_station_ids.len() - 1);
                let m0 = t.route_poly_meters[cur_idx];
                let m1 = t.route_poly_meters[next_idx];
                let head_m = m0 + (m1 - m0) * t.progress_to_next;
                (head_m / t.poly_total_meters).clamp(0.0, 1.0)
            } else {
                let n_segs = t.route_station_ids.len().saturating_sub(1).max(1) as f32;
                let raw_frac = ((t.current_station_idx as f32 + t.progress_to_next) / n_segs).clamp(0.0, 1.0);
                if t.reversed { 1.0 - raw_frac } else { raw_frac }
            };
            let dir = if t.reversed { -1.0 } else { 1.0 };
            self.trains_buffer.push(t.lat as f32);
            self.trains_buffer.push(t.lon as f32);
            self.trains_buffer.push(heading);
            self.trains_buffer.push(speed);
            self.trains_buffer.push(status);
            self.trains_buffer.push(occ);
            self.trains_buffer.push(l_idx as f32);
            self.trains_buffer.push(t.series.parse::<f32>().unwrap_or(446.0));
            self.trains_buffer.push(route_frac);
            self.trains_buffer.push(dir);
        }
    }

    fn recompute_live_kpis(&mut self) {
        let mut active_count = 0usize;
        let mut on_time = 0usize;
        let mut sum_delay_min = 0.0f32;
        let mut sum_sat_pen = 0.0f32;
        for t in &self.trains {
            if !t.active {
                continue;
            }
            active_count += 1;
            if t.delay_sec < 300 {
                on_time += 1;
            }
            sum_delay_min += (t.delay_sec.max(0) as f32) / 60.0;
            let occ = if t.capacity > 0 { t.passengers as f32 / t.capacity as f32 } else { 0.0 };
            if occ > 0.70 {
                sum_sat_pen += (occ - 0.70) * 35.0;
            }
        }
        let base_punct = if active_count > 0 {
            (on_time as f32 / active_count as f32) * 100.0
        } else {
            98.0
        };
        self.punctuality_pct = (base_punct - self.incident_punctuality_penalty).clamp(0.0, 100.0);

        let avg_delay_min = if active_count > 0 { sum_delay_min / active_count as f32 } else { 0.0 };
        let avg_sat_pen = if active_count > 0 { sum_sat_pen / active_count as f32 } else { 0.0 };
        let avg_wait = if !self.stations.is_empty() {
            self.stations.iter().map(|s| s.waiting_passengers as f32).sum::<f32>() / self.stations.len() as f32
        } else {
            0.0
        };
        let queue_pen = (avg_wait - 120.0).max(0.0) * 0.04;
        self.satisfaction_pct =
            (90.0 - avg_delay_min * 2.5 - avg_sat_pen - queue_pen + self.incident_satisfaction_delta).clamp(0.0, 100.0);
    }

    pub fn apply_decision(&mut self, cost_eur: i64, delay_delta_min: i32, satisfaction_delta: f32) {
        self.cost_eur += cost_eur;
        self.incident_punctuality_penalty = (self.incident_punctuality_penalty + (delay_delta_min as f32 * 0.4)).max(0.0);
        self.incident_satisfaction_delta += satisfaction_delta;
        self.incidents_resolved += 1;
        self.recompute_live_kpis();
    }

    pub fn add_station_json(&mut self, json: &str) -> Result<(), JsValue> {
        let mut station: Station =
            serde_json::from_str(json).map_err(|e| JsValue::from_str(&e.to_string()))?;
        if station.waiting_passengers == 0 {
            station.waiting_passengers = if station.is_hub { 180 } else { 45 };
        }
        let idx = self.stations.len();
        self.station_index.insert(station.id.clone(), idx);
        self.stations.push(station);
        self.station_demand_acc.push(0.0);
        Ok(())
    }

    pub fn trigger_atocha_collapse(&mut self) {
        self.incident_punctuality_penalty += 14.0;
        self.incident_satisfaction_delta -= 10.0;
        self.cost_eur += 4500;
        if let Some(&atocha_idx) = self.station_index.get("18000") {
            self.stations[atocha_idx].waiting_passengers =
                (self.stations[atocha_idx].waiting_passengers + 600).min(self.stations[atocha_idx].platform_capacity);
        }
        for t in &mut self.trains {
            if t.route_station_ids.iter().any(|id| id == "18000") {
                t.delay_sec += 240;
            }
        }
        self.recompute_live_kpis();
        self.sync_trains_buffer();
    }

    pub fn reset_clock(&mut self, start_minute: u32) {
        self.sim_seconds = start_minute * 60;
        self.sim_seconds_frac = 0.0;
        self.tick_count = 0;
        self.total_boarded = 0;
        self.punctuality_pct = 98.0;
        self.satisfaction_pct = 90.0;
        self.incident_punctuality_penalty = 0.0;
        self.incident_satisfaction_delta = 0.0;
        self.cost_eur = 0;
        self.incidents_resolved = 0;
        for (idx, s) in self.stations.iter_mut().enumerate() {
            s.waiting_passengers = if s.is_hub { 180 } else { 45 };
            if let Some(acc) = self.station_demand_acc.get_mut(idx) {
                *acc = 0.0;
            }
        }
        for (idx, t) in self.trains.iter_mut().enumerate() {
            if t.reversed {
                t.route_station_ids.reverse();
                if t.route_poly_meters.len() == t.route_station_ids.len() {
                    t.route_poly_meters.reverse();
                }
                t.reversed = false;
            }
            t.passengers = 0;
            t.delay_sec = 0;
            t.speed_kmh = 0.0;
            t.active = false;
            t.current_station_idx = 0;
            t.progress_to_next = 0.0;
            t.dwell_remaining_sec = 0;
            t.dwell_frac = 0.0;
            t.departure_minute = start_minute + ((idx as u32 % 2) * 8);
            if let Some(first_id) = t.route_station_ids.first() {
                if let Some(&sidx) = self.station_index.get(first_id) {
                    t.lat = self.stations[sidx].lat;
                    t.lon = self.stations[sidx].lon;
                }
            }
        }
        self.sync_trains_buffer();
    }

    pub fn add_line_json(&mut self, json: &str) -> Result<(), JsValue> {
        let line: LineDef =
            serde_json::from_str(json).map_err(|e| JsValue::from_str(&e.to_string()))?;
        let idx = self.lines.len();
        self.line_index.entry(line.short_name.clone()).or_insert(idx);
        self.lines.push(line);
        Ok(())
    }

    pub fn set_line_polyline_profile(
        &mut self,
        line_short: &str,
        station_poly_meters: &[f32],
        total_meters: f32,
        curve_buckets_kmh: &[f32],
    ) {
        if total_meters <= 0.0 {
            return;
        }
        for t in &mut self.trains {
            if t.line_short == line_short {
                t.poly_total_meters = total_meters;
                t.line_length_m = total_meters;
                t.curve_bucket_kmh = curve_buckets_kmh.to_vec();
                if station_poly_meters.len() == t.route_station_ids.len() {
                    let mut pm = station_poly_meters.to_vec();
                    if t.reversed {
                        pm.reverse();
                    }
                    t.route_poly_meters = pm;
                }
            }
        }
        self.sync_trains_buffer();
    }

    pub fn add_train_json(&mut self, json: &str) -> Result<(), JsValue> {
        let mut train: Train =
            serde_json::from_str(json).map_err(|e| JsValue::from_str(&e.to_string()))?;
        if !self.line_index.contains_key(&train.line_short) {
            let next_idx = self.line_index.len();
            self.line_index.insert(train.line_short.clone(), next_idx);
        }
        if let Some(first_id) = train.route_station_ids.first() {
            if let Some(&idx) = self.station_index.get(first_id) {
                train.lat = self.stations[idx].lat;
                train.lon = self.stations[idx].lon;
            }
        }
        self.trains.push(train);
        Ok(())
    }

    pub fn step(&mut self, delta_sec: u32) {
        self.tick_count += 1;
        self.sim_seconds = (self.sim_seconds + delta_sec) % 86400;
        let current_min = self.sim_seconds / 60;
        let band = TimeBand::from_minutes(current_min);
        let mult = band.demand_multiplier();

        for (idx, station) in self.stations.iter_mut().enumerate() {
            let expected = station.base_demand_per_min * mult * (delta_sec as f32 / 60.0);
            let jitter = 0.8 + self.rng.next_f32() * 0.4;
            let acc = self.station_demand_acc.get_mut(idx).map(|v| {
                *v += expected * jitter;
                let whole = v.floor() as u32;
                *v -= whole as f32;
                whole
            }).unwrap_or(0);
            station.waiting_passengers =
                (station.waiting_passengers + acc).min(station.platform_capacity);
        }

        movement::step_trains(
            &mut self.trains,
            &mut self.stations,
            &self.station_index,
            current_min,
            delta_sec,
            &mut self.total_boarded,
        );
        self.recompute_live_kpis();
        self.sync_trains_buffer();
    }

    pub fn step_f32(&mut self, delta_sec: f32) {
        if delta_sec <= 0.0 {
            return;
        }
        self.tick_count += 1;
        self.sim_seconds_frac += delta_sec;
        let whole = self.sim_seconds_frac.floor() as u32;
        if whole > 0 {
            self.sim_seconds_frac -= whole as f32;
            self.sim_seconds = (self.sim_seconds + whole) % 86400;
        }
        let current_min = self.sim_seconds / 60;
        let band = TimeBand::from_minutes(current_min);
        let mult = band.demand_multiplier();

        for (idx, station) in self.stations.iter_mut().enumerate() {
            let expected = station.base_demand_per_min * mult * (delta_sec / 60.0);
            let jitter = 0.8 + self.rng.next_f32() * 0.4;
            let acc = self.station_demand_acc.get_mut(idx).map(|v| {
                *v += expected * jitter;
                let w = v.floor() as u32;
                *v -= w as f32;
                w
            }).unwrap_or(0);
            station.waiting_passengers =
                (station.waiting_passengers + acc).min(station.platform_capacity);
        }

        movement::step_trains_dt(
            &mut self.trains,
            &mut self.stations,
            &self.station_index,
            current_min,
            delta_sec,
            &mut self.total_boarded,
        );
        self.recompute_live_kpis();
        self.sync_trains_buffer();
    }

    pub fn station_details_json(&self, station_id_or_name: &str) -> String {
        let found = self
            .station_index
            .get(station_id_or_name)
            .copied()
            .or_else(|| self.stations.iter().position(|s| s.name == station_id_or_name));
        if let Some(idx) = found {
            movement::build_station_details_json(
                &self.stations[idx],
                &self.lines,
                &self.trains,
                &self.stations,
                &self.station_index,
            )
        } else {
            serde_json::json!({
                "id": station_id_or_name,
                "name": station_id_or_name,
                "is_hub": false,
                "waiting_passengers": 0,
                "lines": [],
                "next_trains": [],
            })
            .to_string()
        }
    }

    pub fn train_details_json(&self, train_id: &str) -> String {
        if let Some(t) = self.trains.iter().find(|t| t.id == train_id) {
            let next_idx = (t.current_station_idx + 1).min(t.route_station_ids.len().saturating_sub(1));
            let next_name = t
                .route_station_ids
                .get(next_idx)
                .and_then(|id| self.station_index.get(id))
                .map(|&i| self.stations[i].name.clone())
                .unwrap_or_else(|| "-".into());
            let dest_name = t
                .route_station_ids
                .last()
                .and_then(|id| self.station_index.get(id))
                .map(|&i| self.stations[i].name.clone())
                .unwrap_or_else(|| "-".into());
            serde_json::json!({
                "id": t.id,
                "line_short": t.line_short,
                "series": t.series,
                "speed_kmh": t.speed_kmh.round() as u32,
                "dwell_remaining_sec": t.dwell_remaining_sec,
                "passengers": t.passengers,
                "capacity": t.capacity,
                "delay_sec": t.delay_sec,
                "next_station": next_name,
                "destination": dest_name,
                "active": t.active,
            })
            .to_string()
        } else {
            "{}".into()
        }
    }

    pub fn sim_time_minutes(&self) -> u32 {
        self.sim_seconds / 60
    }

    pub fn sim_seconds(&self) -> u32 {
        self.sim_seconds
    }

    pub fn tick_count(&self) -> u64 {
        self.tick_count
    }

    pub fn station_count(&self) -> usize {
        self.stations.len()
    }

    pub fn train_count(&self) -> usize {
        self.trains.len()
    }

    pub fn total_boarded(&self) -> u64 {
        self.total_boarded
    }

    pub fn snapshot_json(&self) -> String {
        serde_json::json!({
            "tick": self.tick_count,
            "sim_minutes": self.sim_seconds / 60,
            "total_boarded": self.total_boarded,
            "punctuality_pct": self.punctuality_pct,
            "satisfaction_pct": self.satisfaction_pct,
            "cost_eur": self.cost_eur,
            "incidents_resolved": self.incidents_resolved,
            "stations": self.stations,
            "trains": self.trains,
        })
        .to_string()
    }
}

#[wasm_bindgen]
pub struct CareerEngine {
    year: u32,
    budget_m: f32,
    fleet_units: u32,
    fleet_avg_age: f32,
    drivers: u32,
    station_staff: u32,
    maint_staff: u32,
    satisfaction: f32,
    fired: bool,
}

#[wasm_bindgen]
impl CareerEngine {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self {
            year: 1,
            budget_m: 12.0,
            fleet_units: 85,
            fleet_avg_age: 11.0,
            drivers: 520,
            station_staff: 420,
            maint_staff: 260,
            satisfaction: 85.0,
            fired: false,
        }
    }

    pub fn advance_year(&mut self, event_budget_delta: f32, event_sat_delta: f32) {
        if self.fired {
            return;
        }
        self.year += 1;
        self.fleet_avg_age += 0.9;
        let maint_cost = if self.fleet_avg_age > 15.0 { 7.0 } else { 3.2 };
        let net = 5.8 - maint_cost + event_budget_delta;
        self.budget_m += net;
        self.satisfaction = (self.satisfaction + event_sat_delta).clamp(0.0, 100.0);
        if self.budget_m < -8.0 || self.satisfaction < 55.0 {
            self.fired = true;
        }
    }

    pub fn buy_train(&mut self) -> bool {
        if self.budget_m >= 4.5 && !self.fired {
            self.budget_m -= 4.5;
            self.fleet_units += 1;
            self.fleet_avg_age = (self.fleet_avg_age - 0.3).max(3.0);
            true
        } else {
            false
        }
    }

    pub fn is_fired(&self) -> bool {
        self.fired
    }

    pub fn budget_m(&self) -> f32 {
        self.budget_m
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_station(id: &str, name: &str, lat: f64, lon: f64) -> Station {
        Station {
            id: id.into(),
            name: name.into(),
            lat,
            lon,
            is_hub: true,
            tunnel_group: None,
            platform_capacity: 2000,
            waiting_passengers: 0,
            base_demand_per_min: 10.0,
        }
    }

    #[test]
    fn deterministic_rng_same_seed() {
        let mut s1 = Simulation::new(999, 480);
        let mut s2 = Simulation::new(999, 480);
        s1.stations.push(sample_station("1", "Atocha", 40.40, -3.69));
        s2.stations.push(sample_station("1", "Atocha", 40.40, -3.69));
        s1.station_index.insert("1".into(), 0);
        s2.station_index.insert("1".into(), 0);

        s1.step(60);
        s2.step(60);
        assert_eq!(s1.stations[0].waiting_passengers, s2.stations[0].waiting_passengers);
    }

    #[test]
    fn train_respects_departure_schedule() {
        let mut sim = Simulation::new(1, 330); // 05:30
        sim.stations.push(sample_station("1", "Atocha", 40.40, -3.69));
        sim.stations.push(sample_station("2", "Sol", 40.41, -3.70));
        sim.station_index.insert("1".into(), 0);
        sim.station_index.insert("2".into(), 1);
        sim.trains.push(Train {
            id: "T1".into(),
            line_id: "10T0001C1".into(),
            line_short: "C1".into(),
            series: "465".into(),
            capacity: 900,
            passengers: 0,
            speed_kmh: 80.0,
            departure_minute: 335, // 05:35
            active: false,
            route_station_ids: vec!["1".into(), "2".into()],
            current_station_idx: 0,
            progress_to_next: 0.0,
            dwell_remaining_sec: 20,
            delay_sec: 0,
            lat: 40.40,
            lon: -3.69,
            reversed: false,
            line_length_m: 35000.0,
            dwell_frac: 0.0,
            route_poly_meters: Vec::new(),
            poly_total_meters: 0.0,
            curve_bucket_kmh: Vec::new(),
        });

        sim.step(60); // 05:31
        assert!(!sim.trains[0].active);
        for _ in 0..5 {
            sim.step(60); // 05:36
        }
        assert!(sim.trains[0].active);
    }

    #[test]
    fn passengers_board_without_loss() {
        let mut sim = Simulation::new(7, 480);
        sim.stations.push(sample_station("1", "Atocha", 40.40, -3.69));
        sim.stations.push(sample_station("2", "Sol", 40.41, -3.70));
        sim.station_index.insert("1".into(), 0);
        sim.station_index.insert("2".into(), 1);
        sim.stations[0].waiting_passengers = 50;
        sim.trains.push(Train {
            id: "T1".into(),
            line_id: "10T0001C1".into(),
            line_short: "C1".into(),
            series: "446".into(),
            capacity: 900,
            passengers: 0,
            speed_kmh: 80.0,
            departure_minute: 480,
            active: true,
            route_station_ids: vec!["1".into(), "2".into()],
            current_station_idx: 0,
            progress_to_next: 0.0,
            dwell_remaining_sec: 10,
            delay_sec: 0,
            lat: 40.40,
            lon: -3.69,
            reversed: false,
            line_length_m: 35000.0,
            dwell_frac: 0.0,
            route_poly_meters: Vec::new(),
            poly_total_meters: 0.0,
            curve_bucket_kmh: Vec::new(),
        });

        sim.step(10);
        assert!(sim.trains[0].passengers >= 50);
        assert_eq!(sim.total_boarded, sim.trains[0].passengers as u64);
    }

    #[test]
    fn same_seed_and_steps_produce_identical_snapshot() {
        let mut s1 = Simulation::new(2026, 480);
        let mut s2 = Simulation::new(2026, 480);
        for sim in [&mut s1, &mut s2] {
            sim.stations.push(sample_station("1", "Atocha", 40.40, -3.69));
            sim.stations.push(sample_station("2", "Sol", 40.41, -3.70));
            sim.station_index.insert("1".into(), 0);
            sim.station_index.insert("2".into(), 1);
            sim.trains.push(Train {
                id: "T1".into(),
                line_id: "10T0001C1".into(),
                line_short: "C1".into(),
                series: "465".into(),
                capacity: 900,
                passengers: 0,
                speed_kmh: 80.0,
                departure_minute: 480,
                active: false,
                route_station_ids: vec!["1".into(), "2".into()],
                current_station_idx: 0,
                progress_to_next: 0.0,
                dwell_remaining_sec: 0,
                delay_sec: 0,
                lat: 40.40,
                lon: -3.69,
                reversed: false,
                line_length_m: 35000.0,
            dwell_frac: 0.0,
            route_poly_meters: Vec::new(),
            poly_total_meters: 0.0,
            curve_bucket_kmh: Vec::new(),
            });
        }
        for _ in 0..10 {
            s1.step(30);
            s2.step(30);
        }
        assert_eq!(s1.snapshot_json(), s2.snapshot_json());
    }

    #[test]
    fn train_occupancy_never_exceeds_capacity() {
        let mut sim = Simulation::new(42, 480);
        sim.stations.push(sample_station("1", "Atocha", 40.40, -3.69));
        sim.stations.push(sample_station("2", "Sol", 40.41, -3.70));
        sim.station_index.insert("1".into(), 0);
        sim.station_index.insert("2".into(), 1);
        sim.stations[0].waiting_passengers = 1800;
        sim.trains.push(Train {
            id: "T1".into(),
            line_id: "10T0001C1".into(),
            line_short: "C1".into(),
            series: "446".into(),
            capacity: 500,
            passengers: 0,
            speed_kmh: 80.0,
            departure_minute: 480,
            active: true,
            route_station_ids: vec!["1".into(), "2".into()],
            current_station_idx: 0,
            progress_to_next: 0.0,
            dwell_remaining_sec: 10,
            delay_sec: 0,
            lat: 40.40,
            lon: -3.69,
            reversed: false,
            line_length_m: 35000.0,
            dwell_frac: 0.0,
            route_poly_meters: Vec::new(),
            poly_total_meters: 0.0,
            curve_bucket_kmh: Vec::new(),
        });
        sim.step(10);
        assert_eq!(sim.trains[0].passengers, 500);
        assert!(sim.trains[0].passengers <= sim.trains[0].capacity);
    }

    #[test]
    fn decision_updates_kpis_deterministically() {
        let mut sim = Simulation::new(100, 480);
        sim.apply_decision(2400, 5, 4.0);
        assert_eq!(sim.cost_eur, 2400);
        assert_eq!(sim.incidents_resolved, 1);
        assert_eq!(sim.satisfaction_pct, 94.0);
        assert!((sim.punctuality_pct - 96.0).abs() < 0.01);
    }

    #[test]
    fn kpis_stay_within_valid_bounds() {
        let mut sim = Simulation::new(101, 480);
        for _ in 0..50 {
            sim.apply_decision(500, 20, -10.0);
        }
        assert!(sim.punctuality_pct >= 0.0 && sim.punctuality_pct <= 100.0);
        assert!(sim.satisfaction_pct >= 0.0 && sim.satisfaction_pct <= 100.0);
    }

    #[test]
    fn career_buy_train_reduces_budget_and_age() {
        let mut c = CareerEngine::new();
        assert!(c.buy_train());
        assert_eq!(c.fleet_units, 86);
        assert!((c.budget_m() - 7.5).abs() < 0.01);
    }

    #[test]
    fn career_fires_manager_on_bankruptcy() {
        let mut c = CareerEngine::new();
        c.advance_year(-25.0, 0.0);
        assert!(c.is_fired());
    }

    #[test]
    fn career_staff_and_age_advance_each_year() {
        let mut c = CareerEngine::new();
        c.advance_year(2.0, 1.0);
        assert_eq!(c.year, 2);
        assert!(!c.is_fired());
        assert_eq!(c.drivers + c.station_staff + c.maint_staff, 1200);
    }

    #[test]
    fn train_buffer_matches_train_count() {
        let mut sim = Simulation::new(1, 480);
        sim.trains.push(Train {
            id: "T1".into(),
            line_id: "C-1".into(),
            line_short: "C-1".into(),
            series: "446".into(),
            capacity: 750,
            passengers: 100,
            speed_kmh: 80.0,
            departure_minute: 480,
            active: true,
            route_station_ids: vec![],
            current_station_idx: 0,
            progress_to_next: 0.0,
            dwell_remaining_sec: 20,
            delay_sec: 0,
            lat: 40.4,
            lon: -3.7,
            reversed: false,
            line_length_m: 35000.0,
            dwell_frac: 0.0,
            route_poly_meters: Vec::new(),
            poly_total_meters: 0.0,
            curve_bucket_kmh: Vec::new(),
        });
        sim.step(1);
        assert_eq!(sim.trains_buffer_len(), 10);
    }

    #[test]
    fn speed_is_zero_when_dwelling() {
        let mut sim = Simulation::new(2, 480);
        sim.trains.push(Train {
            id: "T1".into(),
            line_id: "C-1".into(),
            line_short: "C-1".into(),
            series: "446".into(),
            capacity: 750,
            passengers: 0,
            speed_kmh: 80.0,
            departure_minute: 480,
            active: true,
            route_station_ids: vec![],
            current_station_idx: 0,
            progress_to_next: 0.0,
            dwell_remaining_sec: 25,
            delay_sec: 0,
            lat: 40.4,
            lon: -3.7,
            reversed: false,
            line_length_m: 35000.0,
            dwell_frac: 0.0,
            route_poly_meters: Vec::new(),
            poly_total_meters: 0.0,
            curve_bucket_kmh: Vec::new(),
        });
        sim.step(5);
        assert_eq!(sim.trains_buffer[3], 0.0);
    }

    #[test]
    fn scale_8x_advances_8_times_1x() {
        let mut s1 = Simulation::new(3, 480);
        let mut s8 = Simulation::new(3, 480);
        s1.step(60);
        s8.step(480);
        assert_eq!(s8.sim_time_minutes() - 480, (s1.sim_time_minutes() - 480) * 8);
    }

    #[test]
    fn career_initial_state_is_year_1() {
        let c = CareerEngine::new();
        assert_eq!(c.year, 1);
        assert!((c.budget_m() - 12.0).abs() < 0.01);
        assert!(!c.is_fired());
    }

    #[test]
    fn train_buffer_encodes_real_line_index() {
        let mut sim = Simulation::new(4, 480);
        sim.line_index.insert("C1".into(), 0);
        sim.line_index.insert("C2".into(), 1);
        sim.line_index.insert("C3".into(), 2);
        sim.trains.push(Train {
            id: "T1".into(),
            line_id: "C3".into(),
            line_short: "C3".into(),
            series: "450".into(),
            capacity: 1200,
            passengers: 300,
            speed_kmh: 90.0,
            departure_minute: 480,
            active: true,
            route_station_ids: vec![],
            current_station_idx: 0,
            progress_to_next: 0.0,
            dwell_remaining_sec: 15,
            delay_sec: 0,
            lat: 40.4,
            lon: -3.7,
            reversed: false,
            line_length_m: 35000.0,
            dwell_frac: 0.0,
            route_poly_meters: Vec::new(),
            poly_total_meters: 0.0,
            curve_bucket_kmh: Vec::new(),
        });
        sim.trains.push(Train {
            id: "T2".into(),
            line_id: "C3".into(),
            line_short: "C3".into(),
            series: "446".into(),
            capacity: 750,
            passengers: 100,
            speed_kmh: 80.0,
            departure_minute: 480,
            active: true,
            route_station_ids: vec![],
            current_station_idx: 0,
            progress_to_next: 0.0,
            dwell_remaining_sec: 15,
            delay_sec: 0,
            lat: 40.41,
            lon: -3.69,
            reversed: false,
            line_length_m: 35000.0,
            dwell_frac: 0.0,
            route_poly_meters: Vec::new(),
            poly_total_meters: 0.0,
            curve_bucket_kmh: Vec::new(),
        });
        sim.sync_trains_buffer();
        assert_eq!(sim.trains_buffer[6], 2.0);
        assert_eq!(sim.trains_buffer[16], 2.0);
    }

    #[test]
    fn kpis_react_to_delays_saturation_and_atocha_collapse() {
        let mut sim = Simulation::new(42, 480);
        sim.stations.push(sample_station("18000", "Atocha", 40.40, -3.69));
        sim.stations.push(sample_station("18101", "Sol", 40.41, -3.70));
        sim.station_index.insert("18000".into(), 0);
        sim.station_index.insert("18101".into(), 1);
        sim.trains.push(Train {
            id: "T1".into(),
            line_id: "C3".into(),
            line_short: "C3".into(),
            series: "465".into(),
            capacity: 900,
            passengers: 850,
            speed_kmh: 50.0,
            departure_minute: 480,
            active: true,
            route_station_ids: vec!["18000".into(), "18101".into()],
            current_station_idx: 0,
            progress_to_next: 0.5,
            dwell_remaining_sec: 0,
            delay_sec: 360, // >= 5 min retraso
            lat: 40.40,
            lon: -3.69,
            reversed: false,
            line_length_m: 35000.0,
            dwell_frac: 0.0,
            route_poly_meters: Vec::new(),
            poly_total_meters: 0.0,
            curve_bucket_kmh: Vec::new(),
        });
        sim.step(1);
        assert!(sim.punctuality_pct < 50.0, "Expected punctuality drop on >=5min delay");
        assert!(sim.satisfaction_pct < 90.0, "Expected satisfaction drop on saturation + delay");

        let sat_before = sim.satisfaction_pct;
        sim.trigger_atocha_collapse();
        assert!(sim.satisfaction_pct < sat_before);
        assert_eq!(sim.cost_eur, 4500);
    }

    #[test]
    fn next_station_never_skips_route_sequence() {
        let mut sim = Simulation::new(7, 330);
        for (i, name) in ["S1", "S2", "S3", "S4", "S5"].iter().enumerate() {
            sim.stations.push(sample_station(name, name, 40.40 + (i as f64) * 0.01, -3.70));
            sim.station_index.insert((*name).into(), i);
        }
        sim.trains.push(Train {
            id: "SEQ-1".into(),
            line_id: "C1".into(),
            line_short: "C1".into(),
            series: "465".into(),
            capacity: 900,
            passengers: 0,
            speed_kmh: 0.0,
            departure_minute: 330,
            active: false,
            route_station_ids: vec!["S1".into(), "S2".into(), "S3".into(), "S4".into(), "S5".into()],
            current_station_idx: 0,
            progress_to_next: 0.0,
            dwell_remaining_sec: 0,
            delay_sec: 0,
            lat: 40.40,
            lon: -3.69,
            reversed: false,
            line_length_m: 12000.0,
            dwell_frac: 0.0,
            route_poly_meters: Vec::new(),
            poly_total_meters: 0.0,
            curve_bucket_kmh: Vec::new(),
        });
        let mut seen = Vec::new();
        for _ in 0..800 {
            sim.step(2);
            let details: serde_json::Value = serde_json::from_str(&sim.train_details_json("SEQ-1")).unwrap();
            let nxt = details["next_station"].as_str().unwrap().to_string();
            if seen.last() != Some(&nxt) {
                seen.push(nxt);
            }
            if seen.len() >= 4 && seen.contains(&"S5".to_string()) {
                break;
            }
        }
        assert_eq!(&seen[..4], &["S2", "S3", "S4", "S5"]);
    }
}
