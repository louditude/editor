import ColorThief from 'colorthief';

/**
 * Converts RGB to HSL
 * @param {number} r - Red (0-255)
 * @param {number} g - Green (0-255)
 * @param {number} b - Blue (0-255)
 * @returns {Object} {h, s, l} - Hue (0-360), Saturation (0-100), Lightness (0-100)
 */
function rgbToHsl(r, g, b) {
  r /= 255;
  g /= 255;
  b /= 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h, s, l = (max + min) / 2;

  if (max === min) {
    h = s = 0; // achromatic
  } else {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r: h = ((g - b) / d + (g < b ? 6 : 0)) / 6; break;
      case g: h = ((b - r) / d + 2) / 6; break;
      case b: h = ((r - g) / d + 4) / 6; break;
    }
  }

  return {
    h: Math.round(h * 360),
    s: Math.round(s * 100),
    l: Math.round(l * 100)
  };
}

/**
 * Converts HSL to RGB
 * @param {number} h - Hue (0-360)
 * @param {number} s - Saturation (0-100)
 * @param {number} l - Lightness (0-100)
 * @returns {Object} {r, g, b} - Red, Green, Blue (0-255)
 */
function hslToRgb(h, s, l) {
  h /= 360;
  s /= 100;
  l /= 100;

  let r, g, b;

  if (s === 0) {
    r = g = b = l; // achromatic
  } else {
    const hue2rgb = (p, q, t) => {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1/6) return p + (q - p) * 6 * t;
      if (t < 1/2) return q;
      if (t < 2/3) return p + (q - p) * (2/3 - t) * 6;
      return p;
    };

    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    r = hue2rgb(p, q, h + 1/3);
    g = hue2rgb(p, q, h);
    b = hue2rgb(p, q, h - 1/3);
  }

  return {
    r: Math.round(r * 255),
    g: Math.round(g * 255),
    b: Math.round(b * 255)
  };
}

/**
 * Converts RGB to HEX
 * @param {number} r - Red (0-255)
 * @param {number} g - Green (0-255)
 * @param {number} b - Blue (0-255)
 * @returns {string} HEX color in #RRGGBB format
 */
function rgbToHex(r, g, b) {
  const toHex = (n) => {
    const hex = Math.round(n).toString(16);
    return hex.length === 1 ? '0' + hex : hex;
  };
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

/**
 * Applies modifications to a color
 * @param {string} hexColor - HEX color
 * @param {Object} options - Modification options
 * @param {number} options.saturationAdd - Add to saturation (0-1, e.g. 0.2 = +20%)
 * @param {number} options.saturationMultiply - Multiply saturation (e.g. 0.3)
 * @param {number} options.lightnessAdd - Add to lightness (0-1, e.g. 0.3 = +30%)
 * @param {number} options.minLightness - Minimum lightness after modification
 * @returns {Object} {hex, hsl} - Modified color
 */
function modifyColor(hexColor, options = {}) {
  const hex = hexColor.replace('#', '');
  const r = parseInt(hex.substring(0, 2), 16);
  const g = parseInt(hex.substring(2, 4), 16);
  const b = parseInt(hex.substring(4, 6), 16);

  const hsl = rgbToHsl(r, g, b);
  let newSaturation = hsl.s;
  let newLightness = hsl.l;

  // Apply saturation modifications
  if (options.saturationAdd !== undefined) {
    newSaturation = Math.min(100, newSaturation + (100 - newSaturation) * options.saturationAdd);
  }
  if (options.saturationMultiply !== undefined) {
    newSaturation = Math.min(100, newSaturation * options.saturationMultiply);
  }

  // Apply lightness modifications
  if (options.lightnessAdd !== undefined) {
    newLightness = Math.min(100, newLightness + (100 - newLightness) * options.lightnessAdd);
  }
  if (options.minLightness !== undefined && newLightness < options.minLightness) {
    newLightness = options.minLightness;
  }

  const rgb = hslToRgb(hsl.h, newSaturation, newLightness);
  const resultHex = rgbToHex(rgb.r, rgb.g, rgb.b);
  
  return {
    hex: resultHex,
    hsl: { h: hsl.h, s: newSaturation, l: newLightness },
    originalHSL: { h: hsl.h, s: hsl.s, l: hsl.l }
  };
}

/**
 * Extracts the main colors from an image and returns the 3 most saturated ones
 * @param {string|HTMLImageElement|Blob} imageSource - image URL, Image element or Blob
 * @param {number} colorCount - Number of colors to extract (default 10)
 * @returns {Promise<Array<string>>} Array of 3 HEX colors sorted by saturation
 */
export async function extractColorsFromImage(imageSource, colorCount = 10) {
  return new Promise((resolve, reject) => {
    try {
      const img = new Image();
      img.crossOrigin = 'anonymous';

      const handleLoad = () => {
        try {
          // Make sure the image is fully loaded
          if (!img.complete || img.naturalWidth === 0) {
            reject(new Error('Image is not fully loaded'));
            return;
          }

          const colorThief = new ColorThief();
          
          // Get the color palette
          let palette;
          try {
            palette = colorThief.getPalette(img, colorCount);
          } catch (paletteError) {
            // If getting the palette failed, try to get a single color
            try {
              const singleColor = colorThief.getColor(img);
              palette = singleColor ? [singleColor] : [];
            } catch (singleError) {
              reject(new Error(`Failed to extract colors: ${paletteError.message}`));
              return;
            }
          }
          
          if (!palette || palette.length === 0) {
            reject(new Error('Failed to extract colors from image'));
            return;
          }

          console.log(`[color-extractor] Colors extracted from palette:`, palette.length);
          console.log(`[color-extractor] Image size:`, { width: img.naturalWidth, height: img.naturalHeight });

          // Convert RGB arrays to HEX and compute HSL
          // The palette is already sorted by frequency
          const colorsWithHSL = palette.map(([r, g, b], index) => {
            const hex = rgbToHex(r, g, b);
            const hsl = rgbToHsl(r, g, b);
            console.log(`[color-extractor] Color ${index + 1} (by frequency):`, {
              rgb: [r, g, b],
              hex,
              hsl: { h: hsl.h, s: hsl.s.toFixed(1) + '%', l: hsl.l.toFixed(1) + '%' }
            });
            return {
              hex,
              rgb: [r, g, b],
              hsl
            };
          });

          // Find Primary: first color with lightness > 20%
          let primaryColor = null;
          let primaryIndex = -1;
          for (let i = 0; i < colorsWithHSL.length; i++) {
            if (colorsWithHSL[i].hsl.l > 20) {
              primaryColor = colorsWithHSL[i];
              primaryIndex = i;
              console.log(`[color-extractor] Primary found (index ${i + 1}):`, {
                hex: primaryColor.hex,
                lightness: primaryColor.hsl.l.toFixed(1) + '%'
              });
              break;
            }
          }

          // Find Secondary: first color (not primary) with lightness > 20%
          let secondaryColor = null;
          let secondaryIndex = -1;
          for (let i = 0; i < colorsWithHSL.length; i++) {
            if (i !== primaryIndex && colorsWithHSL[i].hsl.l > 20) {
              secondaryColor = colorsWithHSL[i];
              secondaryIndex = i;
              console.log(`[color-extractor] Secondary found (index ${i + 1}):`, {
                hex: secondaryColor.hex,
                lightness: secondaryColor.hsl.l.toFixed(1) + '%'
              });
              break;
            }
          }

          // Find Accent: most saturated of the remaining colors with lightness > 25%
          let accentColor = null;
          const remainingColors = colorsWithHSL.filter((_, i) => i !== primaryIndex && i !== secondaryIndex && colorsWithHSL[i].hsl.l > 25);
          if (remainingColors.length > 0) {
            accentColor = remainingColors.reduce((max, color) => 
              color.hsl.s > max.hsl.s ? color : max
            );
            console.log(`[color-extractor] Accent found (most saturated of remaining with lightness > 25%):`, {
              hex: accentColor.hex,
              saturation: accentColor.hsl.s.toFixed(1) + '%',
              lightness: accentColor.hsl.l.toFixed(1) + '%'
            });
          }

          // Default colors
          const defaultColors = {
            primary: '#F6C68D',
            secondary: '#FFFFFF',
            accent: '#FFFFFF'
          };

          // Process Primary
          let finalPrimary = defaultColors.primary;
          if (primaryColor) {
            // Increase saturation by 0.2
            const modified = modifyColor(primaryColor.hex, { saturationAdd: 0.2 });
            console.log(`[color-extractor] Primary after saturation +0.2:`, {
              original: primaryColor.hex,
              modified: modified.hex,
              originalHSL: modified.originalHSL,
              newHSL: modified.hsl
            });

            // If lightness < 25% after modification, raise lightness by 30%
            if (modified.hsl.l < 25) {
              const brightnessBoosted = modifyColor(modified.hex, { lightnessAdd: 0.3 });
              finalPrimary = brightnessBoosted.hex;
              console.log(`[color-extractor] Primary: lightness < 25%, raising by 30%:`, {
                before: modified.hex,
                after: finalPrimary,
                lightnessBefore: modified.hsl.l.toFixed(1) + '%',
                lightnessAfter: brightnessBoosted.hsl.l.toFixed(1) + '%'
              });
            } else {
              finalPrimary = modified.hex;
            }
          } else {
            console.log(`[color-extractor] Primary not found, using default:`, defaultColors.primary);
          }

          // Process Secondary
          let finalSecondary = defaultColors.secondary;
          if (secondaryColor) {
            // Increase saturation by 0.3
            const modified = modifyColor(secondaryColor.hex, { saturationAdd: 0.3 });
            finalSecondary = modified.hex;
            console.log(`[color-extractor] Secondary after saturation +0.3:`, {
              original: secondaryColor.hex,
              modified: finalSecondary,
              originalHSL: modified.originalHSL,
              newHSL: modified.hsl
            });
          } else {
            console.log(`[color-extractor] Secondary not found, using default:`, defaultColors.secondary);
          }

          // Process Accent
          let finalAccent = defaultColors.accent;
          if (accentColor) {
            // Increase saturation by 0.3
            const modified = modifyColor(accentColor.hex, { saturationAdd: 0.3 });
            finalAccent = modified.hex;
            console.log(`[color-extractor] Accent after saturation +0.3:`, {
              original: accentColor.hex,
              modified: finalAccent,
              originalHSL: modified.originalHSL,
              newHSL: modified.hsl
            });
          } else {
            console.log(`[color-extractor] Accent not found, using default:`, defaultColors.accent);
          }

          const result = [finalPrimary, finalSecondary, finalAccent];
          console.log(`[color-extractor] Final colors:`, {
            primary: finalPrimary,
            secondary: finalSecondary,
            accent: finalAccent
          });

          resolve(result);
        } catch (error) {
          reject(new Error(`Error extracting colors: ${error.message}`));
        }
      };

      img.onerror = () => {
        reject(new Error('Failed to load image'));
      };

      if (imageSource instanceof Blob) {
        const url = URL.createObjectURL(imageSource);
        img.onload = () => {
          handleLoad();
          URL.revokeObjectURL(url);
        };
        img.src = url;
      } else if (imageSource instanceof HTMLImageElement) {
        img.onload = handleLoad;
        img.src = imageSource.src;
      } else if (typeof imageSource === 'string') {
        // Either a data URL or a regular URL
        img.onload = handleLoad;
        img.src = imageSource;
      } else {
        reject(new Error('Unsupported image source type'));
      }
    } catch (error) {
      reject(error);
    }
  });
}

/**
 * Extracts colors from an image with detailed debug info
 * @param {string|HTMLImageElement|Blob} imageSource - image URL, Image element or Blob
 * @param {number} colorCount - Number of colors to extract (default 10)
 * @returns {Promise<Object>} {colors: [primary, secondary, accent], debug: {...}}
 */
export async function extractColorsFromImageDebug(imageSource, colorCount = 10) {
  return new Promise((resolve, reject) => {
    try {
      const img = new Image();
      img.crossOrigin = 'anonymous';

      const handleLoad = () => {
        try {
          if (!img.complete || img.naturalWidth === 0) {
            reject(new Error('Image is not fully loaded'));
            return;
          }

          const colorThief = new ColorThief();
          
          let palette;
          try {
            palette = colorThief.getPalette(img, colorCount);
          } catch (paletteError) {
            try {
              const singleColor = colorThief.getColor(img);
              palette = singleColor ? [singleColor] : [];
            } catch (singleError) {
              reject(new Error(`Failed to extract colors: ${paletteError.message}`));
              return;
            }
          }
          
          if (!palette || palette.length === 0) {
            reject(new Error('Failed to extract colors from image'));
            return;
          }

          // Convert RGB arrays to HEX and compute HSL
          const colorsWithHSL = palette.map(([r, g, b]) => {
            const hex = rgbToHex(r, g, b);
            const hsl = rgbToHsl(r, g, b);
            return {
              hex,
              rgb: [r, g, b],
              hsl
            };
          });

          // Find Primary
          let primaryColor = null;
          let primaryIndex = -1;
          for (let i = 0; i < colorsWithHSL.length; i++) {
            if (colorsWithHSL[i].hsl.l > 20) {
              primaryColor = colorsWithHSL[i];
              primaryIndex = i;
              break;
            }
          }

          // Find Secondary
          let secondaryColor = null;
          let secondaryIndex = -1;
          for (let i = 0; i < colorsWithHSL.length; i++) {
            if (i !== primaryIndex && colorsWithHSL[i].hsl.l > 20) {
              secondaryColor = colorsWithHSL[i];
              secondaryIndex = i;
              break;
            }
          }

          // Find Accent: most saturated of the remaining colors with lightness > 25%
          let accentColor = null;
          const remainingColors = colorsWithHSL.filter((_, i) => i !== primaryIndex && i !== secondaryIndex && colorsWithHSL[i].hsl.l > 25);
          if (remainingColors.length > 0) {
            accentColor = remainingColors.reduce((max, color) => 
              color.hsl.s > max.hsl.s ? color : max
            );
          }

          const defaultColors = {
            primary: '#F6C68D',
            secondary: '#FFFFFF',
            accent: '#FFFFFF'
          };

          // Process Primary
          let finalPrimary = defaultColors.primary;
          let primaryDebug = null;
          if (primaryColor) {
            const afterSaturation = modifyColor(primaryColor.hex, { saturationAdd: 0.2 });
            let afterBrightness = null;
            
            if (afterSaturation.hsl.l < 25) {
              afterBrightness = modifyColor(afterSaturation.hex, { lightnessAdd: 0.3 });
              finalPrimary = afterBrightness.hex;
            } else {
              finalPrimary = afterSaturation.hex;
            }

            primaryDebug = {
              original: {
                hex: primaryColor.hex,
                hsl: primaryColor.hsl,
                rgb: primaryColor.rgb
              },
              afterSaturation: {
                hex: afterSaturation.hex,
                hsl: afterSaturation.hsl
              },
              afterBrightness: afterBrightness ? {
                hex: afterBrightness.hex,
                hsl: afterBrightness.hsl
              } : null
            };
          }

          // Process Secondary
          let finalSecondary = defaultColors.secondary;
          let secondaryDebug = null;
          if (secondaryColor) {
            const afterSaturation = modifyColor(secondaryColor.hex, { saturationAdd: 0.3 });
            finalSecondary = afterSaturation.hex;

            secondaryDebug = {
              original: {
                hex: secondaryColor.hex,
                hsl: secondaryColor.hsl,
                rgb: secondaryColor.rgb
              },
              afterSaturation: {
                hex: afterSaturation.hex,
                hsl: afterSaturation.hsl
              }
            };
          }

          // Process Accent
          let finalAccent = defaultColors.accent;
          let accentDebug = null;
          if (accentColor) {
            const afterSaturation = modifyColor(accentColor.hex, { saturationAdd: 0.3 });
            finalAccent = afterSaturation.hex;

            accentDebug = {
              original: {
                hex: accentColor.hex,
                hsl: accentColor.hsl,
                rgb: accentColor.rgb
              },
              afterSaturation: {
                hex: afterSaturation.hex,
                hsl: afterSaturation.hsl
              }
            };
          }

          resolve({
            colors: [finalPrimary, finalSecondary, finalAccent],
            debug: {
              palette: colorsWithHSL,
              selection: {
                primary: primaryDebug,
                secondary: secondaryDebug,
                accent: accentDebug
              }
            }
          });
        } catch (error) {
          reject(new Error(`Error extracting colors: ${error.message}`));
        }
      };

      img.onerror = () => {
        reject(new Error('Failed to load image'));
      };

      if (imageSource instanceof Blob) {
        const url = URL.createObjectURL(imageSource);
        img.onload = () => {
          handleLoad();
          URL.revokeObjectURL(url);
        };
        img.src = url;
      } else if (imageSource instanceof HTMLImageElement) {
        img.onload = handleLoad;
        img.src = imageSource.src;
      } else if (typeof imageSource === 'string') {
        img.onload = handleLoad;
        img.src = imageSource;
      } else {
        reject(new Error('Unsupported image source type'));
      }
    } catch (error) {
      reject(error);
    }
  });
}

/**
 * Extracts colors from the cover and updates lights in projectStore
 * @param {string|HTMLImageElement|Blob} coverImage - Cover (URL, Image element or Blob)
 * @returns {Promise<Object>} Object with colors {primary, secondary, accent} and `palette` (up to 6)
 */
export async function extractAndAssignColors(coverImage) {
  console.log('[color-extractor] Starting color extraction from cover');
  try {
    const colors = await extractColorsFromImage(coverImage, 10);
    
    const result = {
      primary: colors[0] || '#F6C68D',
      secondary: colors[1] || '#FFFFFF',
      accent: colors[2] || '#FFFFFF',
      // The song's light palette (docs/formats/lighting.md): the first six colours of the cover
      palette: colors.slice(0, 6)
    };
    
    console.log('[color-extractor] Final result:', result);
    
    return result;
  } catch (error) {
    console.warn('[color-extractor] Failed to extract colors from cover:', error);
    // Return default colors
    const fallback = {
      primary: '#F6C68D',
      secondary: '#FFFFFF',
      accent: '#FFFFFF',
      palette: []
    };
    console.log('[color-extractor] Using default colors:', fallback);
    return fallback;
  }
}
