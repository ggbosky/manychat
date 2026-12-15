import { Link } from "react-router";

/**
 * Public legal pages required by Meta (Privacy Policy, Terms, Data deletion instructions).
 * These are a TECHNICAL BASIS describing what the software actually does – not legal advice.
 * Fill in OPERATOR below and have the texts reviewed before going live.
 */
const OPERATOR = {
  name: "[Název provozovatele / IČO]",
  address: "[Adresa sídla]",
  email: "[kontaktní e-mail]",
};

type Kind = "privacy" | "terms" | "data-deletion";
const TITLES: Record<Kind, string> = { privacy: "Zásady ochrany osobních údajů", terms: "Podmínky služby", "data-deletion": "Pokyny k odstranění dat" };

export function LegalPage({ kind }: { kind: Kind }) {
  return (
    <div className="h-full overflow-y-auto bg-canvas">
      <div className="mx-auto max-w-3xl px-5 py-10">
        <div className="mb-6 flex items-center gap-3 text-[13px] text-muted">
          <span className="font-semibold text-fg">FlowDesk</span>
          <Link to="/privacy" className="hover:text-fg">Ochrana údajů</Link>
          <Link to="/terms" className="hover:text-fg">Podmínky</Link>
          <Link to="/data-deletion" className="hover:text-fg">Odstranění dat</Link>
        </div>
        <div className="mb-6 rounded-lg border border-warning/40 bg-warning-soft px-4 py-3 text-[13px] text-warning">
          Šablona vytvořená podle skutečného fungování aplikace. Nejde o právně ověřený dokument – provozovatel ji musí doplnit a nechat zkontrolovat.
        </div>
        <article className="space-y-4 text-[14px] leading-relaxed text-fg-2 [&_h1]:text-2xl [&_h1]:font-semibold [&_h1]:text-fg [&_h2]:mt-8 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-fg [&_li]:ml-5 [&_li]:list-disc">
          <h1>{TITLES[kind]}</h1>
          {kind === "privacy" && <Privacy />}
          {kind === "terms" && <Terms />}
          {kind === "data-deletion" && <Deletion />}
        </article>
      </div>
    </div>
  );
}

function Operator() {
  return <p>Provozovatel (správce osobních údajů): {OPERATOR.name}, {OPERATOR.address}, e-mail: {OPERATOR.email}.</p>;
}

function Privacy() {
  return (
    <>
      <Operator />
      <h2>Jaké údaje zpracováváme</h2>
      <p>Služba FlowDesk automaticky odpovídá na zprávy a komentáře na Instagramu jménem provozovatele připojeného Instagram účtu. Zpracováváme jen údaje, které poskytuje oficiální Instagram API:</p>
      <ul>
        <li>identifikátor uživatele Instagramu (IGSID), uživatelské jméno, jméno a odkaz na profilovou fotografii,</li>
        <li>obsah zpráv a komentářů zaslaných připojenému účtu a odpovědi na ně,</li>
        <li>údaje, které uživatel sám poskytne v konverzaci (např. e-mail nebo telefon v odpovědi na dotaz),</li>
        <li>štítky, poznámky a stav kontaktu přidělené provozovatelem nebo automatizací,</li>
        <li>technické záznamy (čas a výsledek zpracování) bez obsahu zpráv.</li>
      </ul>
      <h2>Účel a právní základ</h2>
      <p>Údaje zpracováváme za účelem odpovídání na dotazy a vedení komunikace se zákazníky (oprávněný zájem provozovatele, případně jednání o smlouvě na žádost subjektu údajů).</p>
      <h2>Doba uložení</h2>
      <p>Konverzace a kontakty uchováváme po dobu nezbytnou k vyřízení komunikace, nejdéle do smazání provozovatelem nebo na žádost subjektu údajů. Technické logy se automaticky mažou po nastavené době (výchozí 30 dní).</p>
      <h2>Příjemci a předávání</h2>
      <p>Data jsou uložena u poskytovatele infrastruktury Cloudflare, Inc. (zpracovatel). Zprávy se odesílají prostřednictvím Meta Platforms (Instagram). Údaje neprodáváme a nepředáváme dalším stranám pro marketing.</p>
      <h2>Zabezpečení</h2>
      <p>Přístupové tokeny jsou šifrovány (AES-256-GCM), hesla jsou uložena jako jednosměrný hash, komunikace probíhá výhradně přes HTTPS a přístup je řízen rolemi.</p>
      <h2>Vaše práva</h2>
      <p>Máte právo na přístup, opravu, výmaz, omezení zpracování, přenositelnost a vznést námitku, a také podat stížnost u dozorového úřadu (v ČR Úřad pro ochranu osobních údajů). Postup výmazu viz <Link className="text-accent" to="/data-deletion">Pokyny k odstranění dat</Link>.</p>
    </>
  );
}

function Terms() {
  return (
    <>
      <Operator />
      <h2>Služba</h2>
      <p>FlowDesk je nástroj pro automatizaci komunikace na Instagramu prostřednictvím oficiálního API společnosti Meta. Uživatel služby odpovídá za obsah automatických zpráv a za dodržování pravidel Meta (Platform Terms, Instagram Community Guidelines) a právních předpisů.</p>
      <h2>Omezení</h2>
      <ul>
        <li>Služba neposílá nevyžádané hromadné zprávy; odpovídá jen v rámci pravidel Instagramu (zejména 24hodinového okna).</li>
        <li>Dostupnost závisí na službách Meta a Cloudflare; nepřetržitý provoz není garantován.</li>
        <li>Je zakázáno používat službu ke spamu, obtěžování nebo obcházení omezení platformy.</li>
      </ul>
      <h2>Odpovědnost</h2>
      <p>Služba je poskytována „tak jak je“. Provozovatel neodpovídá za škody způsobené výpadkem služeb třetích stran nebo změnou jejich API.</p>
      <h2>Ukončení</h2>
      <p>Uživatel může účet kdykoli smazat v Nastavení; tím se smažou i data jeho pracovního prostoru.</p>
    </>
  );
}

function Deletion() {
  return (
    <>
      <Operator />
      <h2>Pokud jste komunikovali s firmou přes Instagram</h2>
      <p>Pošlete e-mail na {OPERATOR.email} s vaším uživatelským jménem na Instagramu a žádostí o výmaz. Do 30 dní smažeme váš kontakt včetně všech zpráv, poznámek, štítků a historie automatizací a potvrdíme vám to.</p>
      <h2>Pokud jste uživatel aplikace FlowDesk</h2>
      <ul>
        <li>Jednotlivý kontakt: <i>Kontakty → detail → Smazat kontakt</i> (trvalé smazání všech souvisejících dat).</li>
        <li>Instagram účet se všemi daty: <i>Připojené účty → Smazat</i>.</li>
        <li>Celý uživatelský účet: <i>Nastavení → Data a soukromí → Smazat můj účet</i>.</li>
      </ul>
      <h2>Odebrání přístupu aplikace</h2>
      <p>Přístup aplikace k Instagram účtu můžete kdykoli odebrat v Instagramu: <i>Nastavení → Aplikace a weby</i>. Po odebrání přestane služba přijímat a odesílat zprávy.</p>
    </>
  );
}
