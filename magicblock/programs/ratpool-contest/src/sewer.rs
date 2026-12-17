//! Paid arena coordinates, in the integer pixels sent by the client.
//! Checked against ARENA_SEWER.zones by scripts/test-contest-map.mjs.
use ratpool_rules::Zone;

const RECTS: [(i32, i32, u32, u32); 17] = [
    (450, 1660, 520, 230),
    (1750, 1620, 540, 230),
    (1700, 1370, 520, 190),
    (3230, 1700, 540, 215),
    (4700, 1400, 520, 230),
    (2700, 875, 540, 230),
    (4500, 915, 520, 230),
    (2700, 355, 540, 230),
    (9950, 1660, 520, 230),
    (8650, 1620, 540, 230),
    (8700, 1370, 520, 190),
    (7170, 1700, 540, 215),
    (5700, 1400, 520, 230),
    (7700, 875, 540, 230),
    (5900, 915, 520, 230),
    (7700, 355, 540, 230),
    (5200, 1420, 320, 330),
];

pub fn zones() -> Vec<Zone> {
    RECTS
        .into_iter()
        .map(|(x, y, width, height)| Zone {
            x,
            y,
            width,
            height,
        })
        .collect()
}
