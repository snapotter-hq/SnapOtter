---
description: "Vilka anonyma användningsdata SnapOtter samlar in, när de skickas, hur valet vid första installationen av skrivbordsappen fungerar och hur en administratör stänger av produktanalysen för hela instansen."
i18n_source_hash: 0a99bee4b394
i18n_provenance: human
i18n_output_hash: d2bcb4645097
i18n_hash_version: 2
---

# Vad SnapOtter samlar in {#what-snapotter-collects}

Anonymous Product Analytics är på som standard i varje instans. En serverinstallation visar ingen fråga vid första start: en administratör kan stänga av det för hela instansen under Settings > System > Privacy, och då upphör all analystrafik och alla kraschrapporter till PostHog och Sentry. Skrivbordsappen frågar under den första installationen med en förkryssad ruta **Dela anonyma användnings- och kraschrapporter**. Låt den vara ikryssad eller avmarkera den innan du startar installationen; avmarkering startar körmiljön med `SNAPOTTER_ANALYTICS_DEFAULT=off`, så analysen börjar avstängd och inget går till PostHog eller Sentry förrän du slår på den igen i Inställningar.

När analys är på skickar SnapOtter till PostHog vilka verktyg och pipelines som körs, hur lång tid de tar, om de lyckas, felkoder och antal filer, tillsammans med instansens anonyma id, dess version, CPU-arkitektur, operativsystem, installationstyp och om den har en GPU. Kraschrapporter skickas till Sentry med filnamn, sökvägar, e-postadresser och värden inom citattecken borttagna. Den skickar aldrig dina filer, deras namn eller sökvägar, deras innehåll, OCR-utdata eller extraherad text, bildmetadata eller din kontoidentitet. PostHog och Sentry är de enda mottagarna av analys och kraschrapporter, och när analys är av skickar servern ingenting till någon av dem. Förfrågningar utanför analysen är separata: skrivbordsappens uppdateringskontroll nedan, körmiljön och uppdateringar som du väljer att ladda ner, valfria AI-modeller och -paket från Hugging Face samt SnapOtters offentliga webbplatser som tas upp i händelselistan.

## Händelser vi skickar (när det är aktiverat) {#events-we-send-when-enabled}

- instance_started: en gång per start, appens version, CPU-arkitektur, operativsystem, driftsättningsläge (`embedded`, `external`, `native` eller `desktop`) och om en GPU finns. På skrivbordet skickas också värddata som appskalet rapporterar: värdens operativsystem (`host_os`), installationsformat (`install_format`: `exe-nsis`, `dmg`, `appimage` eller `deb`), körmiljöns backend (`runtime_backend`: `wsl2`, `vz-vfkit` eller `bwrap`), RAM i hela GB (`host_ram_gb`) och antal processorer (`host_cpus`), samt ledigt diskutrymme (`host_free_disk_gb`) som undre gräns för ett intervall (0, 10, 25, 50, 100, 250, 500, 1000 eller 2000 GB).
- auth_login och auth_login_failed: om en inloggning med lösenord eller OIDC lyckades eller misslyckades, plus en fast felorsak vid lösenordsfel (aldrig användarnamn eller e-postadress).
- tool_used: verktygs-id, status, varaktighet, kategori, om det är ett AI-verktyg, en felkod vid misslyckande och stegnamnet för ett verktyg som rapporterar ett steg för sig (analyssteget i Passport Photo).
- pipeline_executed: antal steg, verktygs-id:n, batch-flagga, antal filer, varaktighet, status.
- ai_bundle_action: paket-id, åtgärd (`install_started`, `installed`, `install_failed`, `uninstalled`, `reset_environment`, `imported`), varaktighet och, vid en misslyckad installation, en felkategori från en fast lista (`oom`, `network`, `disk`, `checksum`, `cpu_unsupported`, `timeout`, `other`). Installationsutdata, sökvägar och felmeddelanden skickas aldrig.
- feedback_submitted och onboarding_survey_submitted: skickad feedback och svar från den första installationsenkäten, med källa, enkät-id och promptvariant. Kontaktnamn, e-post och företag skickas bara om du kryssar i rutan för kontakttillstånd.
- Frontend-användning: vilka verktygssidor som öppnas (`tool_opened`), tillagda filer (`file_added`, endast antal), verktyg startat (`tool_started`), nedladdningar (`result_downloaded`), sparanden (`result_saved`), sökning (`search`, endast antal resultat), batch bearbetad (`batch_processed`), AI-paketpromptar och förfrågningar (`ai_bundle_prompted`, `ai_bundle_requested`), React-krascher fångade av felgränsen (`tool_client_error`), redigerare öppnad, redigerarverktyg använt, exportstatus och felorsak för redigeraren (`editor_opened`, `editor_tool_used`, `editor_exported`), pipeline öppnad, steg tillagt, sparat och mall vald (`pipeline_opened`, `pipeline_step_added`, `pipeline_saved`, `pipeline_template_selected`), klick på startjobb (`starter_job_clicked`) och verktygsförslag, filsläpp (`home_file_dropped`) och verktygsförslag (`home_tool_suggestion_clicked`) på startsidan, automatiseringsprompt visad och accepterad, samt sponsor-klick.
- Feedbackpromptar: när en prompt visas eller stängs (`feedback_prompt_shown`, `feedback_prompt_dismissed`), med källa, enkät-id, variant och stängningstyp (`close`, `dont_ask_again`, `snooze`).
- Försämrade körningar: `tool_run_degraded` när en körnings synkrona svar misslyckas efter att uppladdningen är klar och webbläsaren faller tillbaka på asynkron strömning, med verktygs-id, batch-flagga, utlösare (`socket`, `timeout` eller `http-<status>` som `http-502`) och om förlopp redan hade setts.
- Sidvisningar: `$pageview`, `$pageleave` och `$web_vitals` vid ruttbyten. Frågesträngar, fragment, kampanjparametrar och annonsklicks-id:n tas bort före sändning.
- SnapOtters offentliga webbplatser: snapotter.com, docs.snapotter.com och demo.snapotter.com är våra egna marknadsförings- och dokumentsidor, skilda från din instans. Landnings- och dokumentsidorna använder PostHog för sidvisningar, klick, maskade sessionsuppspelningar, värmekartor, döda klick och webbprestanda, med en förstapartscookie och utan samtyckesbanner; alla tre använder också cookiefria Cloudflare Web Analytics. Landningssidan registrerar `landing_cta_clicked` med vilken knapp som klickades, var den sitter, dess länk och sidans språk.
- Kraschrapporter: feltyp, ett rensat felmeddelande (filnamn, sökvägar, e-postadresser och citerade värden borttagna), en källstack med filbasnamn och, för AI-verktyg, en Python-traceback med endast filbasnamn.

## Vad vi aldrig samlar in {#what-we-never-collect}

- Filnamn eller sökvägar
- Filinnehåll
- OCR-utdatatext
- Bildmetadata (EXIF)
- Extraherad dokumenttext
- Din kontoidentitet

PostHog ser den IP-adress som varje begäran kommer från, som vilken server som helst. Webbläsarens analys går via din instans egen `/ingest`-proxy, så PostHog ser instansens adress och inte slutanvändarens; serverhändelser skickar en platshållare i dess ställe. Vårt PostHog-projekt förkastar adressen det ser i stället för att lagra den.

## Uppdateringsaviseringar {#update-notices}

Medan analys är på frågar servern PostHog med några timmars mellanrum vilken SnapOtter-version som är nyast, med instansens anonyma id och dess version. När en nyare version finns ser administratörer en avisering med en länk till versionsanteckningarna. Avfärdar du den förblir den dold tills nästa version. Inget installeras eller laddas ned åt dig, och när analys är av frågar servern aldrig.

Skrivbordsappen fungerar annorlunda. Den frågar aldrig PostHog. I stället kontrollerar den `dl.snapotter.com` efter en nyare version en minut efter start och sedan en gång om dagen, med en vanlig begäran som inte bär något id. Den kontrollen har en egen brytare, **Check for Updates Automatically** i SnapOtter-menyn, som är på som standard och skild från analysbrytaren. Stänger du av den kontrollerar SnapOtter bara när du väljer **Check for Updates…**. Inget laddas ned eller installeras förrän du säger till.

## Stänga av det {#turning-it-off}

Administratörer: Settings > System > Privacy, stäng av "Anonymous Product Analytics". Det upphör omedelbart, för hela instansen, och inget mer skickas till PostHog eller Sentry. I skrivbordsappen gör avmarkeringen av rutan **Dela anonyma användnings- och kraschrapporter** under den första installationen detsamma innan körmiljön startar. Om du vill bygga en image som aldrig kan skicka något, ange build-argumentet `SNAPOTTER_ANALYTICS=off`. `SNAPOTTER_TELEMETRY=off` i serverns miljö gör detsamma vid körning, utan ombyggnad. Att stänga av analysen stoppar inte skrivbordsappens uppdateringskontroll ovan eller nedladdningar som du själv startar, till exempel uppdateringar och valfria AI-modeller eller -paket från Hugging Face.

Om du vill starta en ny instans med analysen redan av lägger du till `SNAPOTTER_ANALYTICS_DEFAULT=off` i serverns miljö före dess första start. Med Docker Compose lägger du det under `environment:` för appens tjänst, eftersom att ange det bara i `.env` inte når containern.
