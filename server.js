import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import { GoogleGenAI, Type } from "@google/genai";

dotenv.config();

const app = express();
app.use(cors());
app.use(express.json({ limit: "20kb" }));

if (!process.env.GEMINI_API_KEY) {
  console.error("ERROR: GEMINI_API_KEY missing in server environment variables.");
  process.exit(1);
}

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

const rateMap = new Map();
function rateLimit(req, res, next) {
  const ip = req.ip || "unknown";
  const now = Date.now();
  const entry = rateMap.get(ip) || { count: 0, start: now };
  if (now - entry.start > 60000) {
    entry.count = 1;
    entry.start = now;
  } else {
    entry.count += 1;
  }
  rateMap.set(ip, entry);
  if (entry.count > 12) {
    return res.status(429).json({ error: "Too many coach requests. Please wait 1 minute." });
  }
  next();
}

app.get("/health", (_, res) => res.json({ status: "ok", service: "FF SENSI AI Backend" }));

app.post("/api/coach/chat", rateLimit, async (req, res) => {
  try {
    const { message, deviceProfile } = req.body;
    if (!message || typeof message !== "string" || message.length > 400) {
      return res.status(400).json({ error: "Invalid coach message." });
    }
    if (!deviceProfile || !deviceProfile.sensitivity) {
      return res.status(400).json({ error: "Device profile context required." });
    }

    const cur = deviceProfile.sensitivity;
    const prompt = `
You are FF SENSI AI Coach for Garena Free Fire / Free Fire MAX.
Player Device: ${deviceProfile.phone} (${deviceProfile.processor}, ${deviceProfile.ram}GB RAM, ${deviceProfile.hz}Hz, Style: ${deviceProfile.styleLabel})
Current Sensitivity: ${JSON.stringify(cur)}
Player Issue: "${message}"

Rules:
1. Give a concise, practical 2-sentence explanation of why this aim issue happens.
2. Adjust sensitivity values ONLY slightly (maximum +/- 8 points per setting from current values).
3. Keep all sensitivity values within 40 to 200, and Fire Button between 35 and 65.
4. Never promise guaranteed headshots.
`;

    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            advice: { type: Type.STRING },
            suggestedSensitivity: {
              type: Type.OBJECT,
              properties: {
                "General": { type: Type.INTEGER },
                "Red Dot": { type: Type.INTEGER },
                "2X Scope": { type: Type.INTEGER },
                "4X Scope": { type: Type.INTEGER },
                "Sniper Scope": { type: Type.INTEGER },
                "Free Look": { type: Type.INTEGER },
                "Fire Button": { type: Type.INTEGER }
              },
              required: ["General", "Red Dot", "2X Scope", "4X Scope", "Sniper Scope", "Free Look", "Fire Button"]
            }
          },
          required: ["advice", "suggestedSensitivity"]
        }
      }
    });

    const parsed = JSON.parse(response.text);
    const validated = {};
    for (const key of Object.keys(cur)) {
      const currentVal = Number(cur[key]);
      const aiVal = Number(parsed.suggestedSensitivity[key] ?? currentVal);
      const boundedDelta = Math.max(-10, Math.min(10, aiVal - currentVal));
      if (key === "Fire Button") {
        validated[key] = Math.max(35, Math.min(65, Math.round(currentVal + boundedDelta)));
      } else {
        validated[key] = Math.max(40, Math.min(200, Math.round(currentVal + boundedDelta)));
      }
    }

    res.json({ advice: parsed.advice, suggestedSensitivity: validated });
  } catch (error) {
    console.error("Coach API Error:", error);
    res.status(500).json({ error: "AI Coach temporarily unavailable." });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`FF SENSI AI Secure Backend running on port ${PORT}`));
