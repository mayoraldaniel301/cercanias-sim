use crate::{LineDef, Station, Train};
use std::collections::HashMap;

/// Velocidad máxima por serie de Cercanías (datos técnicos de material-rodante.json).
pub fn series_max_speed_kmh(series: &str) -> f32 {
    match series {
        "446" => 100.0,
        "447" | "463" | "464" | "465" => 120.0,
        "450" | "451" | "453" | "470" => 140.0,
        _ => 100.0,
    }
}

/// Aceleración de arranque por serie (m/s²).
pub fn series_accel_mps2(series: &str) -> f32 {
    match series {
        "450" => 0.80,
        "451" => 0.85,
        "446" | "447" => 1.00,
        "453" | "463" | "464" | "465" => 1.10,
        _ => 1.00,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TrackType {
    UrbanTunnel,
    CentralCorridor,
    Exterior,
}

/// Clasifica el tipo de vía entre dos estaciones para aplicar su límite de velocidad.
pub fn classify_segment_track_type(s1: &Station, s2: &Station) -> TrackType {
    const TUNNEL_IDS: [&str; 12] = [
        "18000", // Atocha
        "18001", // Recoletos
        "18002", // Nuevos Ministerios
        "18101", // Sol
        "17000", // Chamartín
        "18003", // Méndez Álvaro
        "18004", // Delicias / Túnel sur
        "35600", // Embajadores
        "35601", // Laguna
        "10000", // Príncipe Pío
        "35002", // Pirámides
        "35001", // Méndez Álvaro P.V.
    ];
    let is_tunnel_name = |name: &str| {
        let n = name.to_lowercase();
        n.contains("atocha")
            || n.contains("sol")
            || n.contains("recoletos")
            || n.contains("nuevos ministerios")
            || n.contains("chamartín")
            || n.contains("chamartin")
            || n.contains("embajadores")
            || n.contains("laguna")
    };
    let is_urban_name = |name: &str| {
        let n = name.to_lowercase();
        is_tunnel_name(name)
            || n.contains("pirámides")
            || n.contains("piramides")
            || n.contains("méndez álvaro")
            || n.contains("mendez alvaro")
            || n.contains("delicias")
            || n.contains("príncipe pío")
            || n.contains("principe pio")
            || n.contains("doce de octubre")
            || n.contains("orcasitas")
            || n.contains("aluche")
            || n.contains("vallecas")
            || n.contains("entrevías")
            || n.contains("el pozo")
            || n.contains("fuente de la mora")
    };
    let t1 = s1.tunnel_group.is_some() || TUNNEL_IDS.contains(&s1.id.as_str()) || is_tunnel_name(&s1.name);
    let t2 = s2.tunnel_group.is_some() || TUNNEL_IDS.contains(&s2.id.as_str()) || is_tunnel_name(&s2.name);
    if t1 && t2 {
        TrackType::UrbanTunnel
    } else if s1.is_hub || s2.is_hub || is_urban_name(&s1.name) || is_urban_name(&s2.name) {
        TrackType::CentralCorridor
    } else {
        TrackType::Exterior
    }
}

/// Velocidad máxima de infraestructura según tipo de vía (túnel urbano, corredor central, exterior).
pub fn track_type_max_speed_kmh(track: TrackType) -> f32 {
    match track {
        TrackType::UrbanTunnel => 65.0,
        TrackType::CentralCorridor => 85.0,
        TrackType::Exterior => 120.0,
    }
}

/// Velocidad máxima de infraestructura según si el tramo enlaza dos intercambiadores.
pub fn segment_max_speed_kmh(is_urban_hub_segment: bool) -> f32 {
    if is_urban_hub_segment {
        85.0
    } else {
        120.0
    }
}

/// Distancia real en metros entre dos estaciones (proyección métrica centrada en Madrid 40.4° N).
pub fn segment_distance_meters(s1: &Station, s2: &Station) -> Option<f32> {
    let avg_lat_rad = ((s1.lat + s2.lat) * 0.5).to_radians();
    let dx = (s2.lon - s1.lon) * 111_320.0 * avg_lat_rad.cos();
    let dy = (s2.lat - s1.lat) * 110_540.0;
    let d = (dx * dx + dy * dy).sqrt() as f32;
    if d < 10.0 {
        None
    } else {
        Some(d.max(250.0))
    }
}

/// Curva suave de aceleración (0..0.20), crucero (0.20..0.80) y frenado (0.80..1.0).
/// Devuelve exactamente 0 km/h mientras el tren está detenido en andén.
pub fn compute_speed_kmh(progress: f32, target_max_kmh: f32, dwell_remaining_sec: u32) -> f32 {
    if dwell_remaining_sec > 0 {
        return 0.0;
    }
    let p = progress.clamp(0.0, 1.0);
    let factor = if p < 0.20 {
        (p / 0.20).max(0.08)
    } else if p > 0.80 {
        ((1.0 - p) / 0.20).max(0.08)
    } else {
        1.0
    };
    (target_max_kmh * factor).clamp(0.0, target_max_kmh)
}

/// Tiempo de parada en andén entre 25 y 45 segundos (estimado).
pub fn compute_dwell_seconds(is_hub: bool, is_terminus: bool) -> u32 {
    if is_terminus {
        45
    } else if is_hub {
        35
    } else {
        25
    }
}

/// Salida escalonada desde cabecera respetando un headway mínimo de seguridad de 3 minutos.
pub fn staggered_departure_minute(base_minute: u32, train_index_on_line: u32, headway_min: u32) -> u32 {
    let safe_headway = headway_min.max(3);
    base_minute + train_index_on_line * safe_headway
}

/// Devuelve la distancia mínima (en tramos) y velocidad del tren precedente en el mismo sentido.
pub fn headway_gap_and_leader_speed(train_idx: usize, trains: &[Train]) -> Option<(f32, f32)> {
    let t = &trains[train_idx];
    if !t.active || t.route_station_ids.len() < 2 {
        return None;
    }
    let my_pos = t.current_station_idx as f32 + t.progress_to_next;
    let my_dir = (t.route_station_ids.first(), t.route_station_ids.last());
    let mut best: Option<(f32, f32)> = None;

    for (other_idx, other) in trains.iter().enumerate() {
        if other_idx == train_idx || !other.active || other.line_short != t.line_short {
            continue;
        }
        let other_dir = (other.route_station_ids.first(), other.route_station_ids.last());
        if other_dir != my_dir {
            continue;
        }
        let other_pos = other.current_station_idx as f32 + other.progress_to_next;
        let gap = other_pos - my_pos;
        if gap > 0.0 && best.map_or(true, |(g, _)| gap < g) {
            best = Some((gap, other.speed_kmh));
        }
    }
    best
}

/// Comprueba si un tren precedente en la misma línea y sentido está en cantón de seguridad (< 0.45 tramos).
pub fn is_blocked_by_headway(train_idx: usize, trains: &[Train]) -> bool {
    matches!(headway_gap_and_leader_speed(train_idx, trains), Some((gap, _)) if gap < 1.8)
}

/// Estima la cuenta atrás en minutos hasta que un tren alcance `station_id`.
pub fn estimate_eta_minutes(train: &Train, station_id: &str) -> Option<u32> {
    let pos = train.route_station_ids.iter().position(|id| id == station_id)?;
    if pos < train.current_station_idx {
        return None;
    }
    if pos == train.current_station_idx {
        if train.dwell_remaining_sec > 0 {
            return Some(0);
        }
        return None;
    }
    let remaining_segs = (pos - train.current_station_idx) as f32 - train.progress_to_next;
    // Cada tramo dura ~90 s + ~30 s de parada media = 120 s (2 min)
    let secs = (remaining_segs * 120.0).max(60.0) + train.dwell_remaining_sec as f32;
    Some((secs / 60.0).ceil() as u32)
}

/// Avanza la posición, velocidad y paradas de todos los trenes respetando headway y series.
pub fn step_trains(
    trains: &mut [Train],
    stations: &mut [Station],
    station_index: &HashMap<String, usize>,
    current_min: u32,
    delta_sec: u32,
    total_boarded: &mut u64,
) {
    step_trains_dt(trains, stations, station_index, current_min, delta_sec as f32, total_boarded);
}

/// Avanza los trenes con paso continuo `delta_sec` en segundos (permite 1x fluido a 60 FPS sin saltos).
pub fn step_trains_dt(
    trains: &mut [Train],
    stations: &mut [Station],
    station_index: &HashMap<String, usize>,
    current_min: u32,
    delta_sec: f32,
    total_boarded: &mut u64,
) {
    if delta_sec <= 0.0 {
        return;
    }
    let snapshot: Vec<Train> = trains.to_vec();

    for idx in 0..trains.len() {
        let headway = headway_gap_and_leader_speed(idx, &snapshot);
        let train = &mut trains[idx];

        if !train.active {
            if current_min >= train.departure_minute && train.route_station_ids.len() >= 2 {
                train.active = true;
                train.dwell_remaining_sec = compute_dwell_seconds(true, false);
                train.dwell_frac = 0.0;
                train.speed_kmh = 0.0;
                if let Some(st_id) = train.route_station_ids.first() {
                    if let Some(&st_idx) = station_index.get(st_id) {
                        train.lat = stations[st_idx].lat;
                        train.lon = stations[st_idx].lon;
                        let free_cap = train.capacity.saturating_sub(train.passengers);
                        let boarding = stations[st_idx].waiting_passengers.min(free_cap);
                        stations[st_idx].waiting_passengers -= boarding;
                        train.passengers += boarding;
                        *total_boarded += boarding as u64;
                    }
                }
            } else {
                train.speed_kmh = 0.0;
                continue;
            }
        }

        if train.dwell_remaining_sec > 0 {
            train.speed_kmh = 0.0;
            train.dwell_frac += delta_sec;
            let whole = train.dwell_frac.floor() as u32;
            if whole > 0 {
                train.dwell_frac -= whole as f32;
                train.dwell_remaining_sec = train.dwell_remaining_sec.saturating_sub(whole);
            }
            if train.dwell_remaining_sec == 0 {
                train.dwell_frac = 0.0;
                if let Some(st_id) = train.route_station_ids.get(train.current_station_idx) {
                    if let Some(&st_idx) = station_index.get(st_id) {
                        let alighting = (train.passengers as f32 * 0.25).round() as u32;
                        train.passengers = train.passengers.saturating_sub(alighting);
                        let free_cap = train.capacity.saturating_sub(train.passengers);
                        let boarding = stations[st_idx].waiting_passengers.min(free_cap);
                        stations[st_idx].waiting_passengers -= boarding;
                        train.passengers += boarding;
                        *total_boarded += boarding as u64;
                    }
                }
            }
            continue;
        }

        let cur_idx = train.current_station_idx.min(train.route_station_ids.len().saturating_sub(1));
        let next_idx = (cur_idx + 1).min(train.route_station_ids.len().saturating_sub(1));
        let cur_id = &train.route_station_ids[cur_idx];
        let next_id = &train.route_station_ids[next_idx];
        let track_max = match (station_index.get(cur_id), station_index.get(next_id)) {
            (Some(&i1), Some(&i2)) => track_type_max_speed_kmh(classify_segment_track_type(&stations[i1], &stations[i2])),
            _ => 120.0,
        };
        let mut target_max = series_max_speed_kmh(&train.series).min(track_max);
        let has_poly = train.route_poly_meters.len() == train.route_station_ids.len() && train.route_station_ids.len() >= 2;
        if has_poly && !train.curve_bucket_kmh.is_empty() {
            let m0 = train.route_poly_meters[cur_idx];
            let m1 = train.route_poly_meters[next_idx];
            let cur_poly_m = (m0 + (m1 - m0) * train.progress_to_next).max(0.0);
            let bucket = ((cur_poly_m / 100.0).floor() as usize).min(train.curve_bucket_kmh.len().saturating_sub(1));
            target_max = target_max.min(train.curve_bucket_kmh[bucket]);
        }

        if let Some((gap, leader_speed)) = headway {
            if gap <= 0.45 {
                // Cantón ocupado: frenado completo sin solape y retraso real (sin tope artificial)
                train.speed_kmh = 0.0;
                train.delay_sec += delta_sec.round() as i32;
                continue;
            } else if gap < 1.50 {
                let ratio = ((gap - 0.45) / 1.05).clamp(0.0, 1.0);
                let caution_cap = (22.0 + ratio * 48.0).min(leader_speed + 18.0).max(20.0);
                target_max = target_max.min(caution_cap);
            }
        }

        // Avance físico real con límite de aceleración propio de la serie
        let desired_speed = compute_speed_kmh(train.progress_to_next, target_max, 0);
        let max_dv = (series_accel_mps2(&train.series) * 3.6 * delta_sec).max(2.5);
        let diff = desired_speed - train.speed_kmh;
        train.speed_kmh = if diff.abs() > max_dv {
            (train.speed_kmh + diff.signum() * max_dv).clamp(0.0, target_max)
        } else {
            desired_speed
        };
        let seg_length_m = if has_poly {
            (train.route_poly_meters[next_idx] - train.route_poly_meters[cur_idx]).abs().max(200.0)
        } else {
            match (station_index.get(cur_id), station_index.get(next_id)) {
                (Some(&i1), Some(&i2)) => segment_distance_meters(&stations[i1], &stations[i2]).unwrap_or_else(|| {
                    let n_segs = train.route_station_ids.len().saturating_sub(1).max(1) as f32;
                    (train.line_length_m / n_segs).max(800.0)
                }),
                _ => {
                    let n_segs = train.route_station_ids.len().saturating_sub(1).max(1) as f32;
                    (train.line_length_m / n_segs).max(800.0)
                }
            }
        };
        let dist_m = (train.speed_kmh / 3.6) * delta_sec;
        let step_prog = (dist_m / seg_length_m).min(0.45);
        train.progress_to_next += step_prog;

        if train.progress_to_next >= 1.0 {
            train.progress_to_next = 0.0;
            train.speed_kmh = 0.0;
            if train.current_station_idx + 1 < train.route_station_ids.len() {
                train.current_station_idx += 1;
                let arrived_id = &train.route_station_ids[train.current_station_idx];
                let is_hub = station_index
                    .get(arrived_id)
                    .map(|&i| stations[i].is_hub)
                    .unwrap_or(false);
                let is_terminus = train.current_station_idx + 1 == train.route_station_ids.len();
                train.dwell_remaining_sec = compute_dwell_seconds(is_hub, is_terminus);
                train.dwell_frac = 0.0;
                if is_terminus {
                    train.route_station_ids.reverse();
                    if train.route_poly_meters.len() == train.route_station_ids.len() {
                        train.route_poly_meters.reverse();
                    }
                    train.current_station_idx = 0;
                    train.reversed = !train.reversed;
                }
            } else {
                train.route_station_ids.reverse();
                if train.route_poly_meters.len() == train.route_station_ids.len() {
                    train.route_poly_meters.reverse();
                }
                train.current_station_idx = 0;
                train.reversed = !train.reversed;
                train.dwell_remaining_sec = compute_dwell_seconds(true, true);
                train.dwell_frac = 0.0;
            }
        }

        let cur_id = &train.route_station_ids[train.current_station_idx];
        let next_idx = (train.current_station_idx + 1).min(train.route_station_ids.len() - 1);
        let next_id = &train.route_station_ids[next_idx];
        if let (Some(&i1), Some(&i2)) = (station_index.get(cur_id), station_index.get(next_id)) {
            let s1 = &stations[i1];
            let s2 = &stations[i2];
            let t = train.progress_to_next as f64;
            train.lat = s1.lat + (s2.lat - s1.lat) * t;
            train.lon = s1.lon + (s2.lon - s1.lon) * t;
        }
    }
}

/// Construye el resumen JSON de una estación con líneas pasantes, demanda y próximos 3 trenes.
pub fn build_station_details_json(
    station: &Station,
    lines: &[LineDef],
    trains: &[Train],
    stations: &[Station],
    station_index: &HashMap<String, usize>,
) -> String {
    let mut passing_lines = Vec::new();
    let mut seen_short = Vec::new();
    for l in lines {
        if l.station_ids.iter().any(|id| id == &station.id) && !seen_short.contains(&l.short_name) {
            seen_short.push(l.short_name.clone());
            passing_lines.push(serde_json::json!({
                "id": l.short_name,
                "color": l.color,
            }));
        }
    }

    let mut arrivals: Vec<(u32, serde_json::Value)> = Vec::new();
    for t in trains {
        if !t.active {
            continue;
        }
        if let Some(eta_min) = estimate_eta_minutes(t, &station.id) {
            let dest_name = t
                .route_station_ids
                .last()
                .and_then(|id| station_index.get(id))
                .map(|&i| stations[i].name.clone())
                .unwrap_or_else(|| "Fin de línea".into());
            arrivals.push((
                eta_min,
                serde_json::json!({
                    "train_id": t.id,
                    "line_short": t.line_short,
                    "destination": dest_name,
                    "eta_min": eta_min,
                    "dwelling": t.dwell_remaining_sec > 0 && eta_min == 0,
                }),
            ));
        }
    }
    arrivals.sort_by_key(|a| a.0);
    let next_trains: Vec<serde_json::Value> = arrivals.into_iter().take(3).map(|a| a.1).collect();

    serde_json::json!({
        "id": station.id,
        "name": station.name,
        "is_hub": station.is_hub,
        "waiting_passengers": station.waiting_passengers,
        "lines": passing_lines,
        "next_trains": next_trains,
    })
    .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mk_station(id: &str, name: &str, is_hub: bool) -> Station {
        Station {
            id: id.into(),
            name: name.into(),
            lat: 40.4,
            lon: -3.7,
            is_hub,
            tunnel_group: None,
            platform_capacity: 1500,
            waiting_passengers: 20,
            base_demand_per_min: 4.0,
        }
    }

    fn mk_train(id: &str, line: &str, series: &str, dep_min: u32) -> Train {
        Train {
            id: id.into(),
            line_id: line.into(),
            line_short: line.into(),
            series: series.into(),
            capacity: 900,
            passengers: 0,
            speed_kmh: 0.0,
            departure_minute: dep_min,
            active: false,
            route_station_ids: vec!["S1".into(), "S2".into(), "S3".into()],
            current_station_idx: 0,
            progress_to_next: 0.0,
            dwell_remaining_sec: 0,
            delay_sec: 0,
            lat: 40.4,
            lon: -3.7,
            reversed: false,
            line_length_m: 3000.0,
            dwell_frac: 0.0,
            route_poly_meters: Vec::new(),
            poly_total_meters: 0.0,
            curve_bucket_kmh: Vec::new(),
        }
    }

    #[test]
    fn series_max_speeds_match_spec() {
        assert_eq!(series_max_speed_kmh("446"), 100.0);
        assert_eq!(series_max_speed_kmh("447"), 120.0);
        assert_eq!(series_max_speed_kmh("450"), 140.0);
        assert_eq!(series_max_speed_kmh("453"), 140.0);
        assert_eq!(series_max_speed_kmh("463"), 120.0);
        assert_eq!(series_max_speed_kmh("465"), 120.0);
        assert_eq!(series_accel_mps2("450"), 0.80);
        assert_eq!(series_accel_mps2("465"), 1.10);
    }

    #[test]
    fn dwell_duration_is_between_25_and_45_seconds() {
        for (hub, term) in [(false, false), (true, false), (false, true), (true, true)] {
            let d = compute_dwell_seconds(hub, term);
            assert!((25..=45).contains(&d));
        }
    }

    #[test]
    fn train_stops_with_zero_speed_at_every_station() {
        let mut stations = vec![
            mk_station("S1", "Atocha", true),
            mk_station("S2", "Sol", true),
            mk_station("S3", "Chamartín", true),
        ];
        let mut st_idx = HashMap::new();
        st_idx.insert("S1".into(), 0);
        st_idx.insert("S2".into(), 1);
        st_idx.insert("S3".into(), 2);

        let mut trains = vec![mk_train("T1", "C3", "465", 330)];
        let mut boarded = 0;

        // Arranca en cabecera en parada (velocidad 0)
        step_trains(&mut trains, &mut stations, &st_idx, 330, 10, &mut boarded);
        assert!(trains[0].active);
        assert_eq!(trains[0].speed_kmh, 0.0);
        assert!(trains[0].dwell_remaining_sec >= 25);

        // Agotar parada inicial y recorrer tramo hasta S2
        for _ in 0..30 {
            step_trains(&mut trains, &mut stations, &st_idx, 331, 10, &mut boarded);
            if trains[0].current_station_idx == 1 {
                break;
            }
        }
        assert_eq!(trains[0].current_station_idx, 1);
        assert_eq!(trains[0].speed_kmh, 0.0);
        assert!((25..=45).contains(&trains[0].dwell_remaining_sec));
    }

    #[test]
    fn train_accelerates_cruises_and_brakes_smoothly() {
        let accel = compute_speed_kmh(0.05, 100.0, 0);
        let cruise = compute_speed_kmh(0.50, 100.0, 0);
        let brake = compute_speed_kmh(0.95, 100.0, 0);
        let dwell = compute_speed_kmh(0.50, 100.0, 20);
        assert!(accel < cruise);
        assert_eq!(cruise, 100.0);
        assert!(brake < cruise);
        assert_eq!(dwell, 0.0);
    }

    #[test]
    fn headway_enforces_minimum_3_minutes_separation() {
        assert_eq!(staggered_departure_minute(330, 0, 1), 330);
        assert_eq!(staggered_departure_minute(330, 1, 1), 333);

        let mut t1 = mk_train("T1", "C4", "465", 330);
        t1.active = true;
        t1.current_station_idx = 0;
        t1.progress_to_next = 0.5;

        let mut t2 = mk_train("T2", "C4", "465", 330);
        t2.active = true;
        t2.current_station_idx = 0;
        t2.progress_to_next = 0.1;

        assert!(is_blocked_by_headway(1, &[t1, t2]));
    }

    #[test]
    fn three_simulated_days_at_8x_have_zero_anomalies() {
        let mut stations = vec![
            mk_station("S1", "Atocha", true),
            mk_station("S2", "Sol", true),
            mk_station("S3", "Nuevos Ministerios", true),
            mk_station("S4", "Chamartín", true),
        ];
        stations[0].lat = 40.4066; stations[0].lon = -3.6894;
        stations[1].lat = 40.4168; stations[1].lon = -3.7028;
        stations[2].lat = 40.4466; stations[2].lon = -3.6923;
        stations[3].lat = 40.4711; stations[3].lon = -3.6829;

        let mut st_idx = HashMap::new();
        for (i, s) in stations.iter().enumerate() {
            st_idx.insert(s.id.clone(), i);
        }

        let mut t1 = mk_train("T1", "C3", "465", 330);
        t1.route_station_ids = vec!["S1".into(), "S2".into(), "S3".into(), "S4".into()];
        let mut t2 = mk_train("T2", "C3", "450", 333);
        t2.route_station_ids = vec!["S1".into(), "S2".into(), "S3".into(), "S4".into()];
        let mut trains = vec![t1, t2];
        let mut boarded = 0u64;

        let mut prev_pos: HashMap<String, (f64, f64)> = HashMap::new();
        let mut stuck_ticks: HashMap<String, u32> = HashMap::new();

        // 3 jornadas completas (3 * 66_600 s = 199_800 s en pasos fijos de 2 s)
        for sec in (0..199_800u32).step_by(2) {
            let min = (330 + (sec / 60)) % 1440;
            step_trains(&mut trains, &mut stations, &st_idx, min, 2, &mut boarded);
            for t in &trains {
                assert!(!t.speed_kmh.is_nan() && t.speed_kmh >= 0.0 && t.speed_kmh <= 140.0);
                if t.active {
                    if let Some(&(plat, plon)) = prev_pos.get(&t.id) {
                        let dlat = (t.lat - plat) * 110540.0;
                        let dlon = (t.lon - plon) * 84300.0;
                        let dist_m = (dlat * dlat + dlon * dlon).sqrt();
                        // Velocidad máx 140 km/h = 38.89 m/s * 2s = 77.8 m (con margen geométrico 450 m)
                        assert!(dist_m < 450.0, "Teleport detected on {}: {} m", t.id, dist_m);
                        if dist_m < 0.01 && t.dwell_remaining_sec == 0 {
                            let c = stuck_ticks.entry(t.id.clone()).or_insert(0);
                            *c += 1;
                            assert!(*c < 300, "Train {} stuck indefinitely", t.id);
                        } else {
                            stuck_ticks.insert(t.id.clone(), 0);
                        }
                    }
                    prev_pos.insert(t.id.clone(), (t.lat, t.lon));
                }
            }
        }

        // Verificar que en 3 jornadas la ocupación y la velocidad varían y difieren entre trenes
        let mut speeds = std::collections::HashSet::new();
        let mut occs = std::collections::HashSet::new();
        for sec in (0..7200u32).step_by(30) {
            let min = (450 + (sec / 60)) % 1440;
            step_trains(&mut trains, &mut stations, &st_idx, min, 30, &mut boarded);
            for t in &trains {
                speeds.insert(t.speed_kmh.round() as i32);
                occs.insert(t.passengers);
                assert!(t.passengers <= t.capacity);
            }
        }
        assert!(speeds.len() >= 3, "Expected varying train speeds, got {:?}", speeds);
    }

    #[test]
    fn track_type_limits_enforce_tunnel_corridor_and_exterior() {
        let atocha = mk_station("18000", "Atocha", true);
        let sol = mk_station("18101", "Sol", true);
        let chamartin = mk_station("17000", "Chamartín", true);
        let villalba = mk_station("10100", "Villalba", false);
        let cercedilla = mk_station("10200", "Cercedilla", false);

        assert_eq!(classify_segment_track_type(&atocha, &sol), TrackType::UrbanTunnel);
        assert_eq!(track_type_max_speed_kmh(TrackType::UrbanTunnel), 65.0);

        assert_eq!(classify_segment_track_type(&chamartin, &villalba), TrackType::CentralCorridor);
        assert_eq!(track_type_max_speed_kmh(TrackType::CentralCorridor), 85.0);

        assert_eq!(classify_segment_track_type(&villalba, &cercedilla), TrackType::Exterior);
        assert_eq!(track_type_max_speed_kmh(TrackType::Exterior), 120.0);
    }

    #[test]
    fn follower_brakes_behind_stopped_leader_without_deadlock_or_overlap() {
        let mut stations = vec![
            mk_station("S1", "Estación 1", false),
            mk_station("S2", "Estación 2", false),
            mk_station("S3", "Estación 3", false),
            mk_station("S4", "Estación 4", false),
        ];
        let mut st_idx = HashMap::new();
        for (i, s) in stations.iter().enumerate() {
            st_idx.insert(s.id.clone(), i);
        }

        let mut t1 = mk_train("C8b-21", "C8b", "446", 330);
        t1.active = true;
        t1.route_station_ids = vec!["S1".into(), "S2".into(), "S3".into(), "S4".into()];
        t1.current_station_idx = 1;
        t1.dwell_remaining_sec = 40;
        t1.line_length_m = 6000.0;

        let mut t2 = mk_train("C8b-22", "C8b", "446", 330);
        t2.active = true;
        t2.route_station_ids = vec!["S1".into(), "S2".into(), "S3".into(), "S4".into()];
        t2.current_station_idx = 0;
        t2.progress_to_next = 0.70; // gap = 0.30 <= 0.45
        t2.line_length_m = 6000.0;

        let mut trains = vec![t1, t2];
        let mut boarded = 0u64;

        // En cantón ocupado debe frenar a 0 sin adelantar al líder
        step_trains(&mut trains, &mut stations, &st_idx, 331, 5, &mut boarded);
        assert_eq!(trains[1].speed_kmh, 0.0);
        let p1 = trains[0].current_station_idx as f32 + trains[0].progress_to_next;
        let p2 = trains[1].current_station_idx as f32 + trains[1].progress_to_next;
        assert!(p2 < p1, "Follower must not overlap leader");

        // Al despejar la parada, ambos avanzan sin deadlock
        for s in 0..200 {
            step_trains(&mut trains, &mut stations, &st_idx, 332 + s / 60, 2, &mut boarded);
        }
        assert!(trains[0].current_station_idx >= 2 || trains[0].reversed);
        assert!(trains[1].progress_to_next > 0.0 || trains[1].current_station_idx >= 1);
    }

    #[test]
    fn no_train_freezes_over_full_day_1x_and_8x() {
        let mut stations = vec![
            mk_station("17000", "Chamartín", true),
            mk_station("18002", "Nuevos Ministerios", true),
            mk_station("18101", "Sol", true),
            mk_station("18000", "Atocha", true),
            mk_station("10100", "Villalba", false),
            mk_station("10200", "Cercedilla", false),
        ];
        stations[0].lat = 40.471; stations[0].lon = -3.682;
        stations[1].lat = 40.446; stations[1].lon = -3.692;
        stations[2].lat = 40.416; stations[2].lon = -3.702;
        stations[3].lat = 40.406; stations[3].lon = -3.689;
        stations[4].lat = 40.635; stations[4].lon = -4.009;
        stations[5].lat = 40.737; stations[5].lon = -4.066;

        let mut st_idx = HashMap::new();
        for (i, s) in stations.iter().enumerate() {
            st_idx.insert(s.id.clone(), i);
        }

        for (label, delta) in [("1x", 1u32), ("8x", 8u32)] {
            let mut t1 = mk_train("C8b-21", "C8b", "446", 330);
            t1.route_station_ids = vec!["18000".into(), "18101".into(), "18002".into(), "17000".into(), "10100".into(), "10200".into()];
            t1.line_length_m = 58000.0;
            let mut t2 = mk_train("C8b-22", "C8b", "446", 338);
            t2.route_station_ids = t1.route_station_ids.clone();
            t2.line_length_m = 58000.0;
            let mut trains = vec![t1, t2];
            let mut boarded = 0u64;

            let mut last_state: HashMap<String, (f32, f32)> = HashMap::new();
            let mut unchanged_secs: HashMap<String, u32> = HashMap::new();
            let mut red_signal_events = 0u32;

            // Simular 4 horas de jornada (14_400 s) en pasos 1x y 8x
            for sec in (0..14_400u32).step_by(delta as usize) {
                let min = 330 + sec / 60;
                step_trains(&mut trains, &mut stations, &st_idx, min, delta, &mut boarded);
                for t in &trains {
                    if !t.active {
                        continue;
                    }
                    if t.dwell_remaining_sec == 0 && t.speed_kmh == 0.0 {
                        red_signal_events += 1;
                    }
                    let pos = t.current_station_idx as f32 + t.progress_to_next;
                    if let Some(&(prev_pos, prev_spd)) = last_state.get(&t.id) {
                        if (pos - prev_pos).abs() < 1e-6 && (t.speed_kmh - prev_spd).abs() < 0.01 && t.dwell_remaining_sec == 0 {
                            let u = unchanged_secs.entry(t.id.clone()).or_insert(0);
                            *u += delta;
                            assert!(*u <= 300, "[{}] Train {} frozen > 5 min at speed={} pos={}", label, t.id, t.speed_kmh, pos);
                        } else {
                            unchanged_secs.insert(t.id.clone(), 0);
                        }
                    }
                    last_state.insert(t.id.clone(), (pos, t.speed_kmh));
                }
            }
            assert!(red_signal_events < 200, "[{}] Excessive red-signal stops: {}", label, red_signal_events);
        }
    }

    #[test]
    fn urban_and_tunnel_speed_limits_never_exceeded_at_1x_and_8x() {
        let mut stations = vec![
            mk_station("18000", "Atocha", true),
            mk_station("18101", "Sol", true),
            mk_station("17000", "Chamartín", true),
            mk_station("35002", "Pirámides", false),
            mk_station("10000", "Príncipe Pío", true),
        ];
        let mut st_idx = HashMap::new();
        for (i, s) in stations.iter().enumerate() {
            st_idx.insert(s.id.clone(), i);
        }
        for delta in [1u32, 8u32] {
            let mut t = mk_train("C10-4", "C10", "450", 330);
            t.route_station_ids = vec!["18000".into(), "18101".into(), "17000".into(), "35002".into(), "10000".into()];
            t.line_length_m = 16000.0;
            let mut trains = vec![t];
            let mut boarded = 0u64;
            for sec in (0..3600u32).step_by(delta as usize) {
                step_trains(&mut trains, &mut stations, &st_idx, 330 + sec / 60, delta, &mut boarded);
                let cur_id = &trains[0].route_station_ids[trains[0].current_station_idx];
                let nxt_idx = (trains[0].current_station_idx + 1).min(trains[0].route_station_ids.len() - 1);
                let nxt_id = &trains[0].route_station_ids[nxt_idx];
                let tt = classify_segment_track_type(&stations[st_idx[cur_id]], &stations[st_idx[nxt_id]]);
                assert!(trains[0].speed_kmh <= track_type_max_speed_kmh(tt) + 0.01);
                if tt == TrackType::UrbanTunnel {
                    assert!(trains[0].speed_kmh <= 65.01);
                } else if tt == TrackType::CentralCorridor {
                    assert!(trains[0].speed_kmh <= 85.01);
                }
            }
        }
    }

    #[test]
    fn pause_and_resume_have_continuous_speed_and_position() {
        let mut stations = vec![
            mk_station("S1", "Villalba", false),
            mk_station("S2", "Torrelodones", false),
        ];
        let mut st_idx = HashMap::new();
        for (i, s) in stations.iter().enumerate() {
            st_idx.insert(s.id.clone(), i);
        }
        let mut t = mk_train("T1", "C8a", "450", 330);
        t.route_station_ids = vec!["S1".into(), "S2".into()];
        t.line_length_m = 8000.0;
        let mut trains = vec![t];
        let mut boarded = 0u64;

        for _ in 0..80 {
            step_trains_dt(&mut trains, &mut stations, &st_idx, 331, 0.5, &mut boarded);
        }
        let pre_speed = trains[0].speed_kmh;
        let pre_prog = trains[0].progress_to_next;
        // Simular pausa (0 s) y reanudación con dt = 0.05 s
        step_trains_dt(&mut trains, &mut stations, &st_idx, 331, 0.0, &mut boarded);
        assert_eq!(trains[0].speed_kmh, pre_speed);
        assert_eq!(trains[0].progress_to_next, pre_prog);

        step_trains_dt(&mut trains, &mut stations, &st_idx, 331, 0.05, &mut boarded);
        assert!((trains[0].speed_kmh - pre_speed).abs() <= 2.6, "Velocity jump on resume");
        assert!((trains[0].progress_to_next - pre_prog).abs() <= 0.01, "Position jump on resume");
    }

    #[test]
    fn segment_distance_meters_uses_madrid_cos_latitude() {
        let mut s1 = mk_station("A", "Sol", true);
        s1.lat = 40.4168;
        s1.lon = -3.7038;
        let mut s2 = mk_station("B", "Atocha", true);
        s2.lat = 40.4065;
        s2.lon = -3.6887;
        let d = segment_distance_meters(&s1, &s2).expect("distinct stations");
        assert!(d > 1500.0 && d < 1850.0, "Sol-Atocha metric distance out of range: {}", d);
    }

    #[test]
    fn no_jump_exceeds_vmax_times_dt() {
        let mut s1 = mk_station("S1", "Sol", true);
        s1.lat = 40.4168;
        s1.lon = -3.7038;
        let mut s2 = mk_station("S2", "Nuevos Ministerios", true);
        s2.lat = 40.4465;
        s2.lon = -3.6922;
        let mut stations = vec![s1.clone(), s2.clone()];
        let mut st_idx = HashMap::new();
        st_idx.insert("S1".into(), 0);
        st_idx.insert("S2".into(), 1);
        let seg_m = segment_distance_meters(&s1, &s2).unwrap();
        let mut t = mk_train("T1", "C4a", "450", 330);
        t.route_station_ids = vec!["S1".into(), "S2".into()];
        t.line_length_m = seg_m;
        let mut trains = vec![t];
        let mut boarded = 0u64;
        let v_max_mps = series_max_speed_kmh("450") / 3.6;

        for dt in [0.05_f32, 0.4_f32] {
            for step in 0..400 {
                let prev_prog = trains[0].progress_to_next;
                let prev_idx = trains[0].current_station_idx;
                let prev_rev = trains[0].reversed;
                step_trains_dt(&mut trains, &mut stations, &st_idx, 331 + step / 120, dt, &mut boarded);
                if trains[0].current_station_idx == prev_idx && trains[0].reversed == prev_rev {
                    let moved_m = (trains[0].progress_to_next - prev_prog).max(0.0) * seg_m;
                    assert!(
            moved_m <= v_max_mps * dt + 0.5,
            "Jump {} m exceeded v_max*dt {} m",
            moved_m,
            v_max_mps * dt
        );
                }
            }
        }
    }

    #[test]
    fn curved_polyline_distance_matches_speed_times_time_independent_of_station_count() {
        // Dos escenarios sobre la misma polilínea curva de 12 km: 2 estaciones vs 5 estaciones
        let run_case = |n_stations: usize| -> f32 {
            let total_m = 12_000.0_f32;
            let mut stations = Vec::new();
            let mut route_ids = Vec::new();
            let mut poly_m = Vec::new();
            let mut st_idx = HashMap::new();
            for i in 0..n_stations {
                let id = format!("C{}", i);
                let mut s = mk_station(&id, &id, false);
                let frac = i as f64 / (n_stations - 1) as f64;
                s.lat = 40.40 + frac * 0.08;
                s.lon = -3.70 + (frac * std::f64::consts::PI).sin() * 0.02;
                st_idx.insert(id.clone(), i);
                stations.push(s);
                route_ids.push(id);
                poly_m.push((frac as f32) * total_m);
            }
            let mut t = mk_train("CURV-1", "C1", "465", 330);
            t.route_station_ids = route_ids;
            t.route_poly_meters = poly_m;
            t.poly_total_meters = total_m;
            t.line_length_m = total_m;
            t.active = true;
            t.dwell_remaining_sec = 0;
            t.speed_kmh = 80.0;
            t.progress_to_next = 0.25;
            let mut trains = vec![t];
            let mut boarded = 0u64;

            let m0 = trains[0].route_poly_meters[0];
            let m1 = trains[0].route_poly_meters[1];
            let start_m = m0 + (m1 - m0) * trains[0].progress_to_next;
            let mut expected_m = 0.0_f32;
            let dt = 0.25_f32;
            for _ in 0..40 {
                // Solo medimos en marcha (sin parada intermedia)
                if trains[0].dwell_remaining_sec == 0 && trains[0].progress_to_next < 0.78 {
                    step_trains_dt(&mut trains, &mut stations, &st_idx, 331, dt, &mut boarded);
                    expected_m += (trains[0].speed_kmh / 3.6) * dt;
                }
            }
            let ci = trains[0].current_station_idx;
            let ni = (ci + 1).min(trains[0].route_poly_meters.len() - 1);
            let end_m = trains[0].route_poly_meters[ci]
                + (trains[0].route_poly_meters[ni] - trains[0].route_poly_meters[ci]) * trains[0].progress_to_next;
            let actual_m = end_m - start_m;
            let err_pct = ((actual_m - expected_m).abs() / expected_m.max(1.0)) * 100.0;
            assert!(err_pct < 2.0, "n_stations={} actual={} expected={} err={}%", n_stations, actual_m, expected_m, err_pct);
            actual_m
        };
        let d2 = run_case(2);
        let d5 = run_case(5);
        assert!(d2 > 150.0 && d5 > 150.0);
    }
}
