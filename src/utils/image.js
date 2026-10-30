// Provide beginner-friendly, commented utility helpers for image processing.
// The function resizes an input image file to a PNG data URL and Blob.

import { COVER_SIZE } from "@/constants/project";

// Stretches to width x height (no crop) without smoothing.
export async function resizeImageToPng(file, width = COVER_SIZE, height = COVER_SIZE) {
    if (!(file instanceof Blob)) {
        throw new Error("Expected an image file to resize.");
    }

    if (width <= 0 || height <= 0) {
        throw new Error("Width and height must be greater than zero.");
    }

    return new Promise((resolve, reject) => {
        const reader = new FileReader();

        reader.onload = (event) => {
            const dataUrl = typeof event.target?.result === "string" ? event.target.result : "";

            if (!dataUrl) {
                reject(new Error("Unable to read the image content."));
                return;
            }

            const image = new Image();

            image.onload = () => {
                const canvas = document.createElement("canvas");
                canvas.width = width;
                canvas.height = height;

                const ctx = canvas.getContext("2d");

                if (!ctx) {
                    reject(new Error("Canvas 2D context is not available in this environment."));
                    return;
                }

                // Disable smoothing to keep sharp edges for album covers.
                ctx.imageSmoothingEnabled = false;
                ctx.drawImage(image, 0, 0, width, height);

                const resizedDataUrl = canvas.toDataURL("image/png");

                canvas.toBlob((blob) => {
                    if (!blob) {
                        reject(new Error("Failed to convert the resized image to a Blob."));
                        return;
                    }

                    resolve({
                        dataUrl: resizedDataUrl,
                        blob,
                    });
                }, "image/png");
            };

            image.onerror = () => {
                reject(new Error("Selected file is not a valid image."));
            };

            image.src = dataUrl;
        };

        reader.onerror = () => {
            reject(new Error("Failed to read the selected file."));
        };

        reader.readAsDataURL(file);
    });
}
