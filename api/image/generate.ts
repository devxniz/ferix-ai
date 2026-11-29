
export const maxDuration = 60;

const MODEL = "gemini-3.1-flash-image";
const API_URL =
  "https://generativelanguage.googleapis.com/v1beta/interactions";

const MAX_PROMPT_LENGTH = 4000;
const MAX_BODY_LENGTH = 30_000;

const ASPECT_RATIOS = [
  "1:1",
  "2:3",
  "3:2",
  "3:4",
  "4:3",
  "4:5",
  "5:4",
  "9:16",
  "16:9",
  "21:9",
];

const IMAGE_SIZES = ["1K", "2K", "4K"];

interface ImageRequest {
  prompt?: string;
  aspectRatio?: string;
  imageSize?: string;
}

interface ImageResult {
  error?: {
    message?: string;
  };
  output_image?: {
    data?: string;
    mime_type?: string;
  };
  steps?: Array<{
    type?: string;
    content?: Array<{
      type?: string;
      data?: string;
      mime_type?: string;
    }>;
  }>;
}

function json(data: object, status = 200): Response {
  return Response.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
    },
  });
}

function findGeneratedImage(result: ImageResult) {
  if (result.output_image?.data) {
    return {
      data: result.output_image.data,
      mimeType: result.output_image.mime_type || "image/png",
    };
  }

  for (const step of result.steps || []) {
    for (const item of step.content || []) {
      if (item.type === "image" && item.data) {
        return {
          data: item.data,
          mimeType: item.mime_type || "image/png",
        };
      }
    }
  }

  return null;
}

export default {
  async fetch(request: Request): Promise<Response> {
    if (request.method !== "POST") {
      return json({ error: "Method not allowed." }, 405);
    }

    const apiKey = process.env.GEMINI_API_KEY;

    if (!apiKey) {
      return json({
        error: "Image generation is not configured on the server.",
      }, 500);
    }

    try {
      const contentLength = Number(
        request.headers.get("content-length") || 0
      );

      if (contentLength > MAX_BODY_LENGTH) {
        return json({ error: "Request is too large." }, 413);
      }

      const rawBody = await request.text();

      if (rawBody.length > MAX_BODY_LENGTH) {
        return json({ error: "Request is too large." }, 413);
      }

      let body: ImageRequest;

      try {
        body = JSON.parse(rawBody);
      } catch {
        return json({ error: "Invalid JSON request." }, 400);
      }

      if (!body || typeof body !== "object") {
        return json({ error: "Invalid request body." }, 400);
      }

      const prompt =
        typeof body.prompt === "string" ? body.prompt.trim() : "";

      if (!prompt) {
        return json({
          error: "Please describe the image you want to create.",
        }, 400);
      }

      if (prompt.length > MAX_PROMPT_LENGTH) {
        return json({
          error: `Your prompt is too long. Maximum ${MAX_PROMPT_LENGTH} characters.`,
        }, 400);
      }

      const aspectRatio = ASPECT_RATIOS.includes(
        body.aspectRatio || ""
      )
        ? body.aspectRatio!
        : "1:1";

      const imageSize = IMAGE_SIZES.includes(
        body.imageSize || ""
      )
        ? body.imageSize!
        : "1K";

      const controller = new AbortController();

      const timeout = setTimeout(() => {
        controller.abort();
      }, 55_000);

      let response: Response;

      try {
        response = await fetch(API_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
          },
          body: JSON.stringify({
            model: MODEL,
            input: prompt,
            response_format: {
              type: "image",
              mime_type: "image/png",
              aspect_ratio: aspectRatio,
              image_size: imageSize,
            },
          }),
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timeout);
      }

      let result: ImageResult;

      try {
        result = (await response.json()) as ImageResult;
      } catch {
        console.error("Gemini returned invalid JSON.");

        return json({
          error: "Google returned an invalid response. Please try again.",
        }, 502);
      }

      if (!response.ok) {
        const message =
          result.error?.message ||
          "Google image generation failed. Please try again.";

        console.error("Gemini image API error:", message);

        return json({
          error: message,
        }, response.status === 429 ? 429 : 502);
      }

      const generatedImage = findGeneratedImage(result);

      if (!generatedImage) {
        return json({
          error: "No image was returned. Try changing your prompt.",
        }, 502);
      }

      const { data, mimeType } = generatedImage;

      if (
        !["image/png", "image/jpeg", "image/webp"].includes(mimeType)
      ) {
        return json({
          error: "Google returned an unsupported image format.",
        }, 502);
      }

      if (
        typeof data !== "string" ||
        data.length < 100 ||
        data.length > 25_000_000 ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(data)
      ) {
        return json({
          error: "The generated image data was invalid or too large.",
        }, 502);
      }

      return json({
        imageUrl: `data:${mimeType};base64,${data}`,
        source: "gemini",
        model: MODEL,
        prompt,
        aspectRatio,
        imageSize,
      });
    } catch (error) {
      console.error("Image generation error:", error);

      const timedOut =
        error instanceof Error &&
        (error.name === "TimeoutError" ||
          error.name === "AbortError");

      return json({
        error: timedOut
          ? "Image generation took too long. Please try again."
          : "Unable to generate the image right now. Please try again.",
      }, timedOut ? 504 : 500);
    }
  },
};
