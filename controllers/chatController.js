const Mensagem = require('../models/Mensagem');
const { GoogleGenerativeAI } = require("@google/generative-ai");

// Inicialização com limpeza de espaços
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY?.trim());

// Função de Clima
async function buscarClimaTempoReal(cidade) {
    try {
        const apiKey = process.env.WEATHER_API_KEY?.trim();
        const url = `https://api.openweathermap.org/data/2.5/weather?q=${encodeURIComponent(cidade)}&appid=${apiKey}&units=metric&lang=pt_br`;
        
        const response = await fetch(url);
        const data = await response.json();
        
        if (data.cod !== 200) return { erro: "Cidade não encontrada ou chave inválida." };
        
        return { 
            temperatura: `${data.main.temp.toFixed(1)}°C`, 
            clima: data.weather[0].description, 
            local: data.name 
        };
    } catch (e) {
        return { erro: "Falha na conexão com clima: " + e.message };
    }
}

// Configuração das Ferramentas
const tools = [{
    functionDeclarations: [{
        name: "buscarClimaTempoReal",
        description: "Obtém a temperatura atual de uma cidade.",
        parameters: {
            type: "OBJECT",
            properties: { cidade: { type: "STRING" } },
            required: ["cidade"]
        }
    }]
}];

exports.enviarMensagem = async (req, res) => {
    try {
        const { pergunta } = req.body;
        if (!pergunta) return res.status(400).json({ erro: "Pergunta vazia." });

        // 1. Preparar histórico (Segurança máxima)
        const historicoDB = await Mensagem.find().sort({ dataHora: 1 }).limit(10).lean();
        let history = historicoDB.map(m => ({
            role: m.role === "model" ? "model" : "user",
            parts: [{ text: m.parts[0]?.text || "" }]
        })).filter(m => m.parts[0].text !== "");

        while (history.length > 0 && history[0].role !== 'user') {
            history.shift();
        }

        // 2. Inicializar modelo
        const model = genAI.getGenerativeModel({ 
            model: "gemini-3.1-flash-lite",
            tools: tools
        });

        const chat = model.startChat({ history });

        // 3. Primeira chamada
        let result = await chat.sendMessage(pergunta);
        let response = result.response;

        // 4. Lógica de Função (Loop para garantir resposta)
        const calls = response.functionCalls();
        if (calls && calls.length > 0) {
            console.log("🛠️ IA chamando clima para:", calls[0].args.cidade);
            
            const climaData = await buscarClimaTempoReal(calls[0].args.cidade);
            
            // Envia o resultado da função de volta
            result = await chat.sendMessage([{
                functionResponse: {
                    name: "buscarClimaTempoReal",
                    response: { content: climaData }
                }
            }]);
            response = result.response;
        }

        // 5. Pegar texto final
        const textoFinal = response.text();

        // 6. Salvar e responder
        await Mensagem.create([
            { role: "user", parts: [{ text: pergunta }] },
            { role: "model", parts: [{ text: textoFinal }] }
        ]);

        return res.json({ resposta: textoFinal });

    } catch (error) {
        // AQUI ESTÁ O SEGREDO: Vamos mandar o erro pro chat!
        console.error("ERRO NO SERVIDOR:", error);
        return res.status(500).json({ 
            erro: "DEBUG: " + error.message, // Isso vai aparecer no seu balão do chat
            detalhe: error.stack 
        });
    }
};

exports.limparHistorico = async (req, res) => {
    try {
        await Mensagem.deleteMany({});
        res.json({ mensagem: "Limpo" });
    } catch (e) {
        res.status(500).json({ erro: e.message });
    }
};