if (imageGenPrompt) {
  const imgRes = await fetch("/api/generate-image", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: controller.signal,
    body: JSON.stringify({ prompt: imageGenPrompt }),
  });

  const imgData = (await imgRes.json()) as {
    imageUrl?: string;
    prompt?: string;
    error?: string;
  };

  if (!imgRes.ok || !imgData.imageUrl) {
    throw new Error(imgData.error || "Unable to generate image right now.");
  }
