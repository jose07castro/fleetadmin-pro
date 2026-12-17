/* =========================================================================
   FleetAdmin Pro — Verificación de Pasajeros ("Cliente Seguro") con Gemini Vision
   Analiza DNI Frente, DNI Dorso y Selfie usando GEMINI_API_KEY de entorno.
   Extrae ficha completa y evalúa legibilidad, autenticidad DNI AR y biometría facial.
   ========================================================================= */

require('dotenv').config();
const { GoogleGenAI } = require('@google/genai');

const VISION_MODELS = [
    'gemini-2.5-flash',
    'gemini-flash-lite-latest',
    'gemini-3.5-flash-lite'
];

function _getGeminiKey() {
    if (process.env.GEMINI_API_KEY) return String(process.env.GEMINI_API_KEY).trim();
    try {
        const ga = require('./geminiAgent');
        if (ga && typeof ga.getGeminiKey === 'function') {
            const k = ga.getGeminiKey();
            if (k) return String(k).trim();
        }
    } catch (_) {}
    return null;
}

function _parseDataUrl(dataUrl) {
    const raw = String(dataUrl || '').trim();
    const match = raw.match(/^data:([^;]+);base64,(.+)$/i);
    if (match) {
        return {
            mimeType: match[1] || 'image/jpeg',
            data: match[2]
        };
    }
    return {
        mimeType: 'image/jpeg',
        data: raw
    };
}

function _stripJsonFences(text) {
    let clean = String(text || '').trim();
    if (clean.startsWith('```')) {
        clean = clean.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    }
    return clean;
}

/**
 * Analiza las 3 imágenes (DNI Frente, DNI Dorso, Selfie) con Gemini Vision.
 * @param {object} params
 * @param {string} params.dniFrontBase64
 * @param {string} params.dniBackBase64
 * @param {string} params.selfieBase64
 * @param {string} [params.whatsapp]
 * @returns {Promise<object>}
 */
async function verifyPassengerWithGemini({ dniFrontBase64, dniBackBase64, selfieBase64, whatsapp = '' }) {
    const apiKey = _getGeminiKey();
    if (!apiKey) {
        return {
            ok: false,
            estado: 'pendiente_revision',
            motivo: 'GEMINI_API_KEY no configurada en el servidor. Requiere revisión manual del Administrador.',
            extracted: {
                nombre: '',
                apellido: '',
                dni: '',
                fecha_nacimiento: '',
                domicilio: '',
                sexo: ''
            },
            checks: {
                dni_legible_y_real: false,
                caras_coinciden: false,
                selfie_coincide: false
            },
            modelo: null
        };
    }

    const ai = new GoogleGenAI({ apiKey });
    const frontPart = _parseDataUrl(dniFrontBase64);
    const backPart = _parseDataUrl(dniBackBase64);
    const selfiePart = _parseDataUrl(selfieBase64);

    const prompt = `Eres un sistema estricto de verificación de identidad (KYC) para transporte de pasajeros ("Cliente Seguro") en Argentina.
Se te entregan 3 imágenes en este orden exacto:
1) Foto del DNI argentino — FRENTE.
2) Foto del DNI argentino — DORSO.
3) Selfie en vivo del pasajero.

Número de WhatsApp declarado por el usuario: "${String(whatsapp || '').trim()}".

TAREAS OBLIGATORIAS:
1. Extraer del DNI (frente y dorso) los siguientes campos exactos en JSON:
   - "nombre": nombres tal como figuran en el DNI (o "" si es ilegible).
   - "apellido": apellidos tal como figuran en el DNI (o "" si es ilegible).
   - "dni": número de documento solo dígitos sin puntos (o "" si es ilegible).
   - "fecha_nacimiento": fecha de nacimiento en formato YYYY-MM-DD si es posible (o "" si es ilegible).
   - "domicilio": domicilio completo que figura en el dorso del DNI (o "" si es ilegible).
   - "sexo": "M", "F", "X" o "" si no se distingue.

2. Realizar validación de seguridad:
   - "dni_legible_y_real": true SOLO si ambas caras (frente y dorso) son nítidas/legibles y corresponden visualmente a un DNI tarjeta argentino auténtico (no una captura falsa, no borrosa, no cortada en datos clave).
   - "caras_coinciden": true SOLO si frente y dorso pertenecen claramente al mismo ejemplar/persona (coincidencia de datos visibles, MRZ / trámite / número / coherencia frente-dorso).
   - "selfie_coincide": true SOLO si en la selfie se ve claramente el rostro de una persona real en vivo y coincide razonablemente con el rostro de la foto del DNI frente.
   - "aprobado": true ÚNICAMENTE si dni_legible_y_real === true Y caras_coinciden === true Y selfie_coincide === true Y se extrajeron al menos nombre, apellido y dni válidos. Si hay fotos borrosas, reflejos que tapen datos, dudas en la coincidencia facial o inconsistencia entre frente y dorso, debe ser false.
   - "motivo": explicación breve, clara y precisa en español. Si "aprobado" es false, detallar exactamente qué falló (ej: "Foto del dorso borrosa, no se lee el domicilio", "El rostro de la selfie no coincide claramente con el DNI", "Frente y dorso no coinciden"). Si "aprobado" es true, escribir "Identidad y DNI argentino verificados correctamente con coincidencia facial."

Responde ÚNICAMENTE con un objeto JSON válido con esta estructura exacta (sin markdown ni texto extra):
{
  "nombre": "",
  "apellido": "",
  "dni": "",
  "fecha_nacimiento": "",
  "domicilio": "",
  "sexo": "",
  "dni_legible_y_real": false,
  "caras_coinciden": false,
  "selfie_coincide": false,
  "aprobado": false,
  "motivo": ""
}`;

    const contents = [
        {
            role: 'user',
            parts: [
                { text: prompt },
                { inlineData: { mimeType: frontPart.mimeType, data: frontPart.data } },
                { inlineData: { mimeType: backPart.mimeType, data: backPart.data } },
                { inlineData: { mimeType: selfiePart.mimeType, data: selfiePart.data } }
            ]
        }
    ];

    let lastErr = null;
    for (const modelName of VISION_MODELS) {
        try {
            const response = await ai.models.generateContent({
                model: modelName,
                contents,
                config: {
                    responseMimeType: 'application/json',
                    temperature: 0.1
                }
            });
            const rawText = response && response.text ? _stripJsonFences(response.text) : '';
            if (!rawText) continue;

            const parsed = JSON.parse(rawText);
            const nombre = String(parsed.nombre || '').trim();
            const apellido = String(parsed.apellido || '').trim();
            const dni = String(parsed.dni || '').replace(/\D+/g, '').trim();
            const fecha_nacimiento = String(parsed.fecha_nacimiento || '').trim();
            const domicilio = String(parsed.domicilio || '').trim();
            const sexo = String(parsed.sexo || '').trim().toUpperCase();

            const dniLegibleYReal = Boolean(parsed.dni_legible_y_real);
            const carasCoinciden = Boolean(parsed.caras_coinciden);
            const selfieCoincide = Boolean(parsed.selfie_coincide);
            const hasCoreFields = Boolean(nombre && apellido && dni.length >= 7);

            const aprobado = Boolean(
                parsed.aprobado === true &&
                dniLegibleYReal &&
                carasCoinciden &&
                selfieCoincide &&
                hasCoreFields
            );

            let motivo = String(parsed.motivo || '').trim();
            if (!motivo) {
                motivo = aprobado
                    ? 'Identidad y DNI argentino verificados correctamente con coincidencia facial.'
                    : 'No se pudieron validar todos los requisitos automáticamente; requiere revisión manual del Administrador.';
            } else if (!aprobado && !hasCoreFields && parsed.aprobado === true) {
                motivo = 'No se pudieron extraer nombre, apellido y número de DNI legibles del documento.';
            }

            return {
                ok: true,
                estado: aprobado ? 'cliente_seguro' : 'pendiente_revision',
                aprobado,
                motivo,
                extracted: {
                    nombre,
                    apellido,
                    dni,
                    fecha_nacimiento,
                    domicilio,
                    sexo
                },
                checks: {
                    dni_legible_y_real: dniLegibleYReal,
                    caras_coinciden: carasCoinciden,
                    selfie_coincide: selfieCoincide
                },
                modelo: modelName
            };
        } catch (err) {
            lastErr = err;
            console.warn(`⚠️ [PASSENGER-GEMINI] Modelo ${modelName} falló (${err.status || err.message}), intentando respaldo...`);
        }
    }

    return {
        ok: false,
        estado: 'pendiente_revision',
        aprobado: false,
        motivo: `Error técnico al analizar imágenes con Gemini (${lastErr ? lastErr.message : 'sin respuesta'}). Enviado a revisión manual del Administrador.`,
        extracted: {
            nombre: '',
            apellido: '',
            dni: '',
            fecha_nacimiento: '',
            domicilio: '',
            sexo: ''
        },
        checks: {
            dni_legible_y_real: false,
            caras_coinciden: false,
            selfie_coincide: false
        },
        modelo: null
    };
}

module.exports = {
    verifyPassengerWithGemini
};
