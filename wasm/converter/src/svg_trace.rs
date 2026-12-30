use vtracer::{ColorImage, ColorMode, Config, Hierarchical};

/// Configuration options for SVG vectorization.
pub struct TraceOptions<'a> {
    pub color_mode: &'a str,
    pub hierarchical: &'a str,
    pub filter_speckle: usize,
    pub color_precision: i32,
    pub layer_difference: i32,
    pub corner_threshold: i32,
    pub length_threshold: f64,
    pub splice_threshold: i32,
    pub max_iterations: usize,
    pub path_precision: u32,
}

/// Trace RGBA pixels to SVG string.
///
/// Takes a flat RGBA pixel buffer and configuration parameters,
/// returns an SVG string via vtracer's vectorization engine.
pub fn trace(
    rgba: &[u8],
    width: usize,
    height: usize,
    options: &TraceOptions<'_>,
) -> Result<String, String> {
    let expected = width * height * 4;
    if rgba.len() != expected {
        return Err(format!(
            "Invalid RGBA buffer: expected {} bytes, got {}",
            expected,
            rgba.len()
        ));
    }

    let img = ColorImage {
        pixels: rgba.to_vec(),
        width,
        height,
    };

    let cm = match options.color_mode {
        "binary" => ColorMode::Binary,
        _ => ColorMode::Color,
    };

    let hi = match options.hierarchical {
        "cutout" => Hierarchical::Cutout,
        _ => Hierarchical::Stacked,
    };

    let pp = if options.path_precision == 0 {
        None
    } else {
        Some(options.path_precision)
    };

    let config = Config {
        color_mode: cm,
        hierarchical: hi,
        filter_speckle: options.filter_speckle,
        color_precision: options.color_precision,
        layer_difference: options.layer_difference,
        corner_threshold: options.corner_threshold,
        length_threshold: options.length_threshold,
        splice_threshold: options.splice_threshold,
        max_iterations: options.max_iterations,
        path_precision: pp,
        ..Config::default()
    };

    let svg_file = vtracer::convert(img, config)?;

    Ok(svg_file.to_string())
}
