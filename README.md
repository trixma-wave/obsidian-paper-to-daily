# Paper to Daily — plugin Obsidian

Fotografa una pagina scritta a mano e aggiungila alla daily note di oggi.

**Pipeline:** foto → ridimensionamento/compressione JPEG → **OCR Azure Document Intelligence** (`prebuilt-read`, API `2024-11-30`) → **correzione LLM** (riceve testo OCR + parole a bassa confidenza + glossario + la foto) → anteprima modificabile → inserimento sotto un'intestazione della daily note, con la foto incorporata.

L'LLM corregge solo gli errori di riconoscimento: non riformula, non riassume, non traduce. Le parole ancora incerte vengono evidenziate come `==parola==`.

## Installazione

**Con BRAT (consigliato, funziona anche su iPhone):**
1. Installa **BRAT** dai plugin della community.
2. Apri `obsidian://brat?plugin=trixma-wave/obsidian-paper-to-daily&version=1.0.4` oppure BRAT → *Add beta plugin* → `trixma-wave/obsidian-paper-to-daily`, versione `1.0.4`.
3. Abilita **Paper to Daily** in Impostazioni → Plugin della community.

**A mano (desktop):** scarica `main.js`, `manifest.json` e `styles.css` dalla release e copiali in `<vault>/.obsidian/plugins/paper-to-daily/`.

Le chiavi API stanno nel **Portachiavi di Obsidian** (SecretStorage, cifrato con il sistema operativo, **non sincronizzato**): vanno inserite una volta su ogni dispositivo. Richiede Obsidian ≥ 1.11.4.

## Configurazione

**OCR — Azure Document Intelligence**
- Crea una risorsa *Document Intelligence* (il tier gratuito F0 dà 500 pagine/mese, max 4 MB per file: il plugin comprime sempre sotto 3,8 MB).
- Copia **Endpoint** (`https://<risorsa>.cognitiveservices.azure.com`) e **Key 1**.
- Lingua: lascia vuoto se mescoli italiano e inglese.

**Correzione LLM** (una delle due)
- **Anthropic:** modello `claude-sonnet-5-5` (default, migliore sulla calligrafia) o `claude-haiku-5-5` (più rapido ed economico).
- **Gemini (gratis):** provider OpenAI-compatibile, base URL `https://generativelanguage.googleapis.com/v1beta/openai`, modello `gemini-flash-lite-latest`, chiave da aistudio.google.com. Nel free tier i modelli Flash più grandi possono rispondere "high demand" (503): il plugin riprova una volta, poi propone l'OCR grezzo.
- **OpenAI-compatibile:** Azure OpenAI / Foundry v1 → base URL `https://<risorsa>.openai.azure.com/openai/v1`, modello = nome del deployment (deve supportare immagini se "Invia anche la foto" è attivo). Funziona anche con OpenAI o un server locale (Ollama, LM Studio).
- **Glossario:** nomi propri e sigle che scrivi spesso. È la leva più efficace sulla qualità.

**Daily note**
- Cartella, formato e template vengono letti da **Periodic Notes** (se attivo) o dal plugin core **Note giornaliere**. Se la nota di oggi non esiste viene creata dal template (`{{date}}`, `{{time}}`, `{{title}}`, `{{date:FORMATO}}`; Templater, se configurato per i nuovi file, la elabora come al solito).
- **Intestazione** (default `## Note cartacee`): ogni foto diventa una voce in fondo a quella sezione, prima della sezione successiva. Se manca viene creata in fondo alla nota.
- **Formato della voce** (default):
  ```
  ### {{time}}
  {{text}}

  {{image}}
  ```
- La foto viene salvata nella **Cartella delle foto** scelta nelle impostazioni (vuota = cartella allegati di Obsidian) come `carta-AAAAMMGG-HHmmss.jpg`, in una copia ridotta (default 1600 px, ~130 KB): OCR e LLM ricevono comunque la foto a piena risoluzione.

## Uso

- **Icona fotocamera** nella ribbon, oppure comando **"Paper to Daily: Scatta foto di una nota cartacea"**: su iPhone apre direttamente la fotocamera posteriore. Puoi aggiungere il comando alla barra degli strumenti mobile.
- **"Importa foto di note cartacee"**: dalla galleria o da file, anche più pagine insieme (un'unica voce, una sola chiamata LLM).
- Con l'anteprima attiva vedi foto, testo corretto (modificabile) e OCR grezzo prima di confermare. "Annulla" non scrive nulla.
- Se l'LLM fallisce, il testo OCR grezzo non va perso: viene proposto/inserito con un avviso.

## Privacy

Le foto vengono inviate ad Azure (OCR) e, se attivo, al provider LLM scelto. Disattiva "Invia anche la foto all'LLM" per mandare all'LLM solo il testo.

## Sviluppo

```bash
npm install
npm run build   # type-check + main.js
npm test        # 23 test unitari (node) + 13 end-to-end in Chrome headless (Playwright)
```

Sorgenti in `src/`: `main.ts` (flusso), `ocr.ts` (Azure DI), `llm.ts` (prompt + Anthropic/OpenAI), `daily.ts` (risoluzione/creazione daily note), `markdown.ts` (inserimento sotto heading), `image.ts` (resize/compressione), `review-modal.ts`, `settings-tab.ts`.
