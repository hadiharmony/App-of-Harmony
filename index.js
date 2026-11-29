/**
 * PromoReel Studio AI — Secure Server-Side AI Backend (Firebase Cloud Functions v2 / Cloud Run)
 *
 * Security Invariants:
 * - GEMINI_API_KEY lives strictly in server-side Secret Manager / environment variables.
 * - Every endpoint verifies a valid Firebase Auth ID Token (`Authorization: Bearer <idToken>`).
 * - Never exposes provider keys or credentials to static frontend files.
 */

const { onRequest } = require("firebase-functions/v2/https");
const admin = require("firebase-admin");
const { GoogleGenAI } = require("@google/genai");

if (!admin.apps.length) {
  admin.initializeApp();
}

const REGION = "asia-southeast1";
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || "*";

function setCors(res) {
  res.set("Access-Control-Allow-Origin", ALLOWED_ORIGIN);
  res.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
}

async function verifyFirebaseUser(req) {
  const authHeader = req.headers.authorization || "";
  if (!authHeader.startsWith("Bearer ")) {
    throw new Error("Missing Firebase Authorization Bearer token.");
  }
  const idToken = authHeader.slice(7).trim();
  return admin.auth().verifyIdToken(idToken);
}

function getGenAiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("Server GEMINI_API_KEY secret is not configured.");
  }
  return new GoogleGenAI({ apiKey });
}

function parseDataUrlImage(dataUrl) {
  if (!dataUrl || typeof dataUrl !== "string") return null;
  const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) return null;
  return { mimeType: match[1], data: match[2] };
}

exports.apiGeneratePromo = onRequest(
  { region: REGION, timeoutSeconds: 60, memory: "512MiB", secrets: ["GEMINI_API_KEY"] },
  async (req, res) => {
    setCors(res);
    if (req.method === "OPTIONS") return res.status(204).send("");
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

    try {
      await verifyFirebaseUser(req);
      const {
        photoBase64 = "",
        productName = "",
        productDescription = "",
        productBenefits = "",
        priceText = "",
        discountText = "",
        promoBadgeText = "",
        productionMode = "both",
        photoTemplate = "luxury",
        photoAspectRatio = "4:5",
        language = "id",
        format = "reels_9_16",
        visualVibe = "luxury_editorial",
        subtitleStyle = "kinetic_pop",
      } = req.body || {};

      const imagePart = parseDataUrlImage(photoBase64);
      if (!imagePart && !productName.trim() && !productDescription.trim()) {
        return res.status(400).json({ error: "Unggah foto produk atau isi informasi produk." });
      }

      const langPrompt =
        language === "id"
          ? "Gunakan Bahasa Indonesia yang estetik, persuasif, modern, dan natural untuk iklan media sosial."
          : "Use persuasive, modern, high-converting commercial English.";

      const textPrompt = `You are an elite commercial creative director, studio product photographer, and social ads strategist.
${langPrompt}
Analyze the uploaded product photo carefully (exact shape, packaging, logo, brand identity, materials, colors, category, emotional appeal) and combine with optional user notes:
- Production Mode: ${productionMode} (video | photo | both)
- Optional Product Name: ${productName || "(Infer from product photo)"}
- Optional Description: ${productDescription || "(Derive compelling points from photo)"}
- Optional Functions & Benefits: ${productBenefits || "(Highlight practical and emotional benefits)"}
- Optional Price: ${priceText || "(Omit if not provided)"}
- Optional Discount: ${discountText || "(Omit if not provided)"}
- Optional Promo Badge: ${promoBadgeText || "(Omit if not provided)"}
- Preferred Photo Ad Template: ${photoTemplate}
- Preferred Photo Ad Aspect Ratio: ${photoAspectRatio}
- Video Format: ${format}
- Visual Vibe: ${visualVibe}
- Subtitle Style: ${subtitleStyle}

Return STRICT raw JSON matching this schema:
{
  "title": "string",
  "productName": "string",
  "productSummary": "string",
  "targetAudience": "string",
  "musicVibe": "string",
  "ctaText": "string",
  "scenes": [
    {
      "sceneNumber": 1,
      "beatRole": "Hook | HeroReveal | Benefit | Lifestyle | SocialProof | CTA",
      "headlineOverlay": "2-5 punchy words",
      "narration": "1-2 energetic sentences",
      "visualPrompt": "commercial lighting and motion direction",
      "cameraMotion": "ZoomIn | ParallaxOrbit | WhipPan | KenBurns | PulseBeat | SlideReveal",
      "transition": "BeatCut | FlashFade | ZoomBlur | LightLeak | SwipeUp",
      "durationSec": 4,
      "sfxCue": "sound cue"
    }
  ],
  "photoAds": [
    {
      "id": "var_1",
      "variationName": "Hero Poster | Lifestyle Spotlight | Promo Flash",
      "template": "luxury | minimalist | cinematic | modern_commercial | lifestyle | beauty | food | fashion | technology",
      "aspectRatio": "9:16 | 1:1 | 4:5 | 16:9",
      "headline": "2-6 bold high-converting commercial words",
      "subheadline": "1 punchy persuasive advertising sentence",
      "priceText": "${priceText}",
      "discountText": "${discountText}",
      "promoBadgeText": "${promoBadgeText}",
      "ctaText": "Short CTA button text",
      "lightingPreset": "studio_softbox | golden_hour | neon_rim | moody_dramatic | clean_daylight | warm_editorial",
      "fontStyle": "editorial_bold | luxury_serif | modern_sans | promo_impact",
      "layoutStyle": "hero_center | bottom_editorial | split_showcase | poster_frame",
      "backgroundPrompt": "Detailed commercial studio backdrop description for AI background replacement while preserving the exact product untouched"
    }
  ],
  "socialHooks": [
    { "angle": "Curiosity | PainPoint | Aesthetic | FOMO | SocialProof", "hookText": "string", "score": 95 }
  ],
  "socialPackages": [
    { "platform": "tiktok | instagram_reels | youtube_shorts | shopee_wa", "hook": "string", "caption": "string", "cta": "string", "hashtags": ["#tag1", "#tag2"] }
  ]
}
Include 5-6 video scenes, 3 distinct high-converting photoAds variations (first variation using template "${photoTemplate}" and aspectRatio "${photoAspectRatio}", and 2 complementary commercial variations), 5 viral hooks, and all 4 platforms in socialPackages. Strictly use user-provided price/discount/promo text if given and never invent fake discounts.`;

      const contents = [];
      if (imagePart) {
        contents.push({ inlineData: imagePart });
      }
      contents.push({ text: textPrompt });

      const ai = getGenAiClient();
      const response = await ai.models.generateContent({
        model: "gemini-3.8-flash",
        contents,
        config: { responseMimeType: "application/json", temperature: 0.7 },
      });

      const parsed = JSON.parse(response.text);
      return res.status(200).json(parsed);
    } catch (err) {
      return res.status(500).json({ error: err.message || "AI promo generation failed." });
    }
  }
);

exports.apiRegenerateSocialKit = onRequest(
  { region: REGION, timeoutSeconds: 60, memory: "256MiB", secrets: ["GEMINI_API_KEY"] },
  async (req, res) => {
    setCors(res);
    if (req.method === "OPTIONS") return res.status(204).send("");
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

    try {
      await verifyFirebaseUser(req);
      const { productName, title, productDescription, productBenefits, targetAudience, visualVibe, language = "id" } =
        req.body || {};

      const langPrompt =
        language === "id"
          ? "Gunakan Bahasa Indonesia yang fresh, viral, dan siap posting."
          : "Use fresh, high-converting commercial English.";

      const ai = getGenAiClient();
      const response = await ai.models.generateContent({
        model: "gemini-3.8-flash",
        contents: `${langPrompt}
Regenerate a fresh social media promo kit for:
Product: ${productName}
Title: ${title}
Description: ${productDescription}
Benefits: ${productBenefits}
Audience: ${targetAudience}
Vibe: ${visualVibe}
Return STRICT JSON:
{
  "ctaText": "string",
  "socialHooks": [{ "angle": "Curiosity|PainPoint|Aesthetic|FOMO|SocialProof", "hookText": "string", "score": 94 }],
  "socialPackages": [{ "platform": "tiktok|instagram_reels|youtube_shorts|shopee_wa", "hook": "string", "caption": "string", "cta": "string", "hashtags": ["#tag"] }]
}`,
        config: { responseMimeType: "application/json", temperature: 0.8 },
      });

      return res.status(200).json(JSON.parse(response.text));
    } catch (err) {
      return res.status(500).json({ error: err.message || "Social kit regeneration failed." });
    }
  }
);

exports.apiRemixPromoPacing = onRequest(
  { region: REGION, timeoutSeconds: 60, memory: "256MiB", secrets: ["GEMINI_API_KEY"] },
  async (req, res) => {
    setCors(res);
    if (req.method === "OPTIONS") return res.status(204).send("");
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

    try {
      await verifyFirebaseUser(req);
      const { productName, productBenefits, visualVibe, format, scenes = [], language = "id" } = req.body || {};
      const ai = getGenAiClient();
      const response = await ai.models.generateContent({
        model: "gemini-3.8-flash",
        contents: `Language: ${language}. Re-edit and supercharge pacing, kinetic headlines, camera motions, and beat transitions for this short promotional product video (${visualVibe}, ${format}).
Product: ${productName}
Benefits: ${productBenefits}
Current Scenes: ${JSON.stringify(scenes)}
Return STRICT JSON: { "musicVibe": "string", "scenes": [{ "sceneNumber": 1, "beatRole": "Hook", "headlineOverlay": "string", "narration": "string", "visualPrompt": "string", "cameraMotion": "ZoomIn", "transition": "BeatCut", "durationSec": 4, "sfxCue": "string" }] }`,
        config: { responseMimeType: "application/json", temperature: 0.65 },
      });

      return res.status(200).json(JSON.parse(response.text));
    } catch (err) {
      return res.status(500).json({ error: err.message || "Remix pacing failed." });
    }
  }
);

exports.apiGeneratePromoFrame = onRequest(
  { region: REGION, timeoutSeconds: 60, memory: "512MiB", secrets: ["GEMINI_API_KEY"] },
  async (req, res) => {
    setCors(res);
    if (req.method === "OPTIONS") return res.status(204).send("");
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

    try {
      await verifyFirebaseUser(req);
      const { photoBase64 = "", productName = "Product", visualVibe = "luxury_editorial", visualPrompt = "" } =
        req.body || {};
      const imagePart = parseDataUrlImage(photoBase64);
      const contents = [];
      if (imagePart) contents.push({ inlineData: imagePart });
      contents.push({
        text: `Create an ultra-aesthetic, studio-grade commercial promotional advertisement shot featuring this exact product (${productName}). Style: ${visualVibe}. Direction: ${visualPrompt}. Hero rim lighting, editorial depth, no text, no watermark.`,
      });

      const ai = getGenAiClient();
      const response = await ai.models.generateContent({
        model: "gemini-nano-banana-2.1",
        contents,
        config: { responseModalities: ["IMAGE"] },
      });

      const parts = response.candidates?.[0]?.content?.parts || [];
      const img = parts.find((p) => p.inlineData?.data);
      if (!img) {
        return res.status(502).json({ error: "AI image model returned no visual frame." });
      }
      return res.status(200).json({
        mimeType: img.inlineData.mimeType || "image/png",
        base64Image: img.inlineData.data,
      });
    } catch (err) {
      return res.status(500).json({ error: err.message || "AI frame staging failed." });
    }
  }
);

exports.apiGeneratePhotoVariations = onRequest(
  { region: REGION, timeoutSeconds: 60, memory: "512MiB", secrets: ["GEMINI_API_KEY"] },
  async (req, res) => {
    setCors(res);
    if (req.method === "OPTIONS") return res.status(204).send("");
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

    try {
      await verifyFirebaseUser(req);
      const {
        photoBase64 = "",
        productName = "",
        productDescription = "",
        productBenefits = "",
        priceText = "",
        discountText = "",
        promoBadgeText = "",
        preferredTemplate = "luxury",
        aspectRatio = "4:5",
        language = "id",
      } = req.body || {};

      const langPrompt =
        language === "id"
          ? "Gunakan Bahasa Indonesia yang persuasif, premium, dan siap jualan."
          : "Use persuasive, premium commercial English.";

      const contents = [];
      const imagePart = parseDataUrlImage(photoBase64);
      if (imagePart) contents.push({ inlineData: imagePart });
      contents.push({
        text: `${langPrompt}
Generate 3 distinct, high-converting Product Photo Ad design variations for:
- Product: ${productName || "Featured Product"}
- Description: ${productDescription}
- Benefits: ${productBenefits}
- User Price: ${priceText}
- User Discount: ${discountText}
- User Promo Badge: ${promoBadgeText}
- Primary Template: ${preferredTemplate}
- Aspect Ratio: ${aspectRatio}

Return STRICT JSON:
{
  "photoAds": [
    {
      "id": "var_1",
      "variationName": "string",
      "template": "luxury | minimalist | cinematic | modern_commercial | lifestyle | beauty | food | fashion | technology",
      "aspectRatio": "${aspectRatio}",
      "headline": "2-6 bold words",
      "subheadline": "1 compelling sentence",
      "priceText": "${priceText}",
      "discountText": "${discountText}",
      "promoBadgeText": "${promoBadgeText}",
      "ctaText": "Short CTA",
      "lightingPreset": "studio_softbox | golden_hour | neon_rim | moody_dramatic | clean_daylight | warm_editorial",
      "fontStyle": "editorial_bold | luxury_serif | modern_sans | promo_impact",
      "layoutStyle": "hero_center | bottom_editorial | split_showcase | poster_frame",
      "backgroundPrompt": "Commercial studio backdrop direction keeping exact product unchanged"
    }
  ]
}`,
      });

      const ai = getGenAiClient();
      const response = await ai.models.generateContent({
        model: "gemini-3.8-flash",
        contents,
        config: { responseMimeType: "application/json", temperature: 0.78 },
      });

      return res.status(200).json(JSON.parse(response.text));
    } catch (err) {
      return res.status(500).json({ error: err.message || "AI photo variations generation failed." });
    }
  }
);

exports.apiGeneratePhotoAdBg = onRequest(
  { region: REGION, timeoutSeconds: 60, memory: "512MiB", secrets: ["GEMINI_API_KEY"] },
  async (req, res) => {
    setCors(res);
    if (req.method === "OPTIONS") return res.status(204).send("");
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

    try {
      await verifyFirebaseUser(req);
      const {
        photoBase64 = "",
        productName = "Product",
        template = "luxury",
        lightingPreset = "studio_softbox",
        aspectRatio = "4:5",
        backgroundPrompt = "",
      } = req.body || {};

      const imagePart = parseDataUrlImage(photoBase64);
      if (!imagePart) {
        return res.status(400).json({ error: "Foto produk sumber diperlukan untuk AI Background Replacement." });
      }

      const strictPrompt = `Commercial product photography studio edit for "${productName}".
STRICT PRODUCT IDENTITY PRESERVATION (MANDATORY):
- Keep the EXACT original product from the reference image completely unchanged in shape, silhouette, proportions, brand logo, printed label text, exact colors, and packaging details.
- Do NOT alter, redraw, distort, replace, or invent any different product or label.
BACKGROUND & STUDIO LIGHTING REPLACEMENT ONLY:
- Style template: ${template}.
- Lighting & color grading: ${lightingPreset}.
- Target framing aspect ratio: ${aspectRatio}.
- Replace ONLY the surrounding background with: ${backgroundPrompt || "an ultra-clean luxury commercial studio pedestal with realistic soft contact shadow, subtle floor reflection, and editorial depth of field"}.
- Leave clean negative space at the top and bottom for advertising typography.
- No text, no watermarks, no badges, no extra logos in the generated photo.`;

      const ai = getGenAiClient();
      const response = await ai.models.generateContent({
        model: "gemini-nano-banana-2.1",
        contents: [{ inlineData: imagePart }, { text: strictPrompt }],
        config: { responseModalities: ["IMAGE"] },
      });

      const parts = response.candidates?.[0]?.content?.parts || [];
      const img = parts.find((p) => p.inlineData?.data);
      if (!img) {
        return res.status(502).json({ error: "Model AI Image tidak mengembalikan gambar." });
      }
      return res.status(200).json({
        mimeType: img.inlineData.mimeType || "image/png",
        base64Image: img.inlineData.data,
      });
    } catch (err) {
      return res.status(500).json({
        error: err.message || "AI Background Replacement gagal (periksa kuota/paket Blaze model gambar).",
      });
    }
  }
);
