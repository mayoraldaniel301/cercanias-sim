use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::*;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum SignalAspect {
    Green,
    Yellow,
    Red,
}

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
pub struct TrackSegment {
    pub id: String,
    pub from_station: String,
    pub to_station: String,
    pub length_km: f32,
    pub max_speed_kmh: f32,
    pub signal: SignalAspect,
    pub occupied_by_train: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Train {
    pub id: String,
    pub line_id: String,
    pub series: String,
    pub capacity: u32,
    pub passengers: u32,
    pub speed_kmh: f32,
    pub dwell_remaining_sec: u32,
    pub current_station_idx: usize,
    pub delay_sec: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SimConfig {
    pub seed: u64,
    pub start_minute: u32, // e.g., 330 for 05:30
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
    rng: Rng,
    stations: Vec<Station>,
    tracks: Vec<TrackSegment>,
    trains: Vec<Train>,
}

#[wasm_bindgen]
impl Simulation {
    #[wasm_bindgen(constructor)]
    pub fn new(seed: u64, start_minute: u32) -> Self {
        Self {
            tick_count: 0,
            sim_seconds: start_minute * 60,
            rng: Rng::new(seed),
            stations: Vec::new(),
            tracks: Vec::new(),
            trains: Vec::new(),
        }
    }

    pub fn add_station_json(&mut self, json: &str) -> Result<(), JsValue> {
        let station: Station =
            serde_json::from_str(json).map_err(|e| JsValue::from_str(&e.to_string()))?;
        self.stations.push(station);
        Ok(())
    }

    pub fn add_train_json(&mut self, json: &str) -> Result<(), JsValue> {
        let train: Train =
            serde_json::from_str(json).map_err(|e| JsValue::from_str(&e.to_string()))?;
        self.trains.push(train);
        Ok(())
    }

    pub fn step(&mut self, delta_sec: u32) {
        self.tick_count += 1;
        self.sim_seconds = (self.sim_seconds + delta_sec) % 86400;
        let band = TimeBand::from_minutes(self.sim_seconds / 60);
        let mult = band.demand_multiplier();

        for station in &mut self.stations {
            let expected = station.base_demand_per_min * mult * (delta_sec as f32 / 60.0);
            let jitter = 0.8 + self.rng.next_f32() * 0.4;
            let arriving = (expected * jitter).round() as u32;
            station.waiting_passengers =
                (station.waiting_passengers + arriving).min(station.platform_capacity);
        }

        for train in &mut self.trains {
            if train.dwell_remaining_sec > 0 {
                train.dwell_remaining_sec = train.dwell_remaining_sec.saturating_sub(delta_sec);
            }
        }
    }

    pub fn sim_time_minutes(&self) -> u32 {
        self.sim_seconds / 60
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

    pub fn snapshot_json(&self) -> String {
        serde_json::json!({
            "tick": self.tick_count,
            "sim_minutes": self.sim_seconds / 60,
            "stations": self.stations,
            "tracks": self.tracks,
            "trains": self.trains,
        })
        .to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deterministic_rng_produces_same_sequence() {
        let mut a = Rng::new(42);
        let mut b = Rng::new(42);
        for _ in 0..10 {
            assert_eq!(a.next_u64(), b.next_u64());
        }
    }

    #[test]
    fn time_band_demand_scales_correctly() {
        assert_eq!(TimeBand::from_minutes(480), TimeBand::MorningPeak);
        assert_eq!(TimeBand::from_minutes(720), TimeBand::MiddayValley);
        assert!(TimeBand::MorningPeak.demand_multiplier() > TimeBand::MiddayValley.demand_multiplier());
    }

    #[test]
    fn simulation_step_advances_time_and_passengers() {
        let mut sim = Simulation::new(1234, 480);
        sim.stations.push(Station {
            id: "17000".into(),
            name: "Atocha".into(),
            lat: 40.4065,
            lon: -3.6908,
            is_hub: true,
            tunnel_group: Some("Atocha".into()),
            platform_capacity: 2000,
            waiting_passengers: 0,
            base_demand_per_min: 10.0,
        });
        sim.step(60);
        assert_eq!(sim.sim_time_minutes(), 481);
        assert!(sim.stations[0].waiting_passengers > 0);
    }
}
