import { PlayingCard } from '../components/PlayingCard';
import type { Card } from '../engine/types.ts';

const example: Array<{ card: Card; label: string }> = [
  { card: { suit: 'herz', rank: 'K' }, label: 'Guter' },
  { card: { suit: 'herz', rank: 'O' }, label: 'Rechter' },
  { card: { suit: 'laub', rank: 'O' }, label: 'Blinder' },
  { card: { suit: 'herz', rank: 'A' }, label: 'Trumpf' },
  { card: { suit: 'eichel', rank: 'A' }, label: 'Farbe' },
];

export function RulesPage() {
  return (
    <section className="page stack rules-page">
      <div className="section-heading">
        <h1>Watten – so wird hier gespielt</h1>
        <p>Südtiroler Blindwatten, wie es am Tisch und auf watten.org üblich ist. Abweichungen sind Tischoptionen.</p>
      </div>

      <div className="panel stack">
        <h2>Karten & Tisch</h2>
        <ul>
          <li>33 Karten: Herz, Schell, Eichel, Laub – je 7 bis Ass – plus der <strong>Weli</strong> (Schell 6).</li>
          <li>Vier Spieler, zwei Teams. Dein Partner sitzt gegenüber. Jeder bekommt 5 Karten, der Rest bleibt liegen.</li>
          <li>Wer rechts vom Geber abhebt, sieht die unterste Karte. Der Geber sieht oben und unten vom Stapel.</li>
          <li>Gespielt wird im Uhrzeigersinn, der Geber wechselt jede Runde.</li>
        </ul>
      </div>

      <div className="panel stack">
        <h2>Ansage</h2>
        <ol>
          <li>Der Spieler links vom Geber sagt den <strong>Schlag</strong> an (einen Wert, z. B. Ober). Er muss ihn selbst haben.</li>
          <li>Dann sagt der Geber den <strong>Trumpf</strong> an (eine Farbe), ebenfalls nur eine Farbe, die er hat.</li>
          <li>
            Beim <strong>Blindwatten</strong> wissen das nur die beiden Ansager. Ihre Partner sind „blind“ und müssen es aus
            dem Spiel lesen – und nehmen ihre Karten erst nach der Ansage auf. Offen gespielt wissen es alle.
          </li>
          <li>Der Schlag-Ansager spielt die erste Karte aus.</li>
        </ol>
        <p>
          <strong>Schönere:</strong> Bevor ein Ansager ansagt, darf er den anderen Ansager einmal pro Runde fragen: „Schönere?“
          Sagt der Ja, werfen beide ihre Karten zurück, sie werden mit dem Stapel gemischt und jeder bekommt fünf neue. Die
          Partner behalten ihre Karten, und die Ansage beginnt von vorn beim Schlag. Sagt er Nein, wird mit den alten Karten
          angesagt.
        </p>
      </div>

      <div className="panel stack">
        <h2>Was sticht was</h2>
        <p>Beispiel: Schlag Ober, Trumpf Herz.</p>
        <div className="rank-ladder">
          {example.map(({ card, label }, i) => (
            <div key={label} className="stack" style={{ justifyItems: 'center', gap: '0.2rem' }}>
              <PlayingCard card={card} size="md" />
              <span className="small-text">
                {i + 1}. {label}
              </span>
            </div>
          ))}
        </div>
        <ol>
          <li><strong>Guter</strong>: der Trumpf einen Wert über dem Schlag (beim Schlag Ass die Trumpf-7). Die höchste Karte.</li>
          <li><strong>Rechter</strong> (Hauptschlag): Schlag in der Trumpffarbe.</li>
          <li><strong>Blinde</strong>: die anderen drei Schläge – gleich stark, der zuerst gespielte gewinnt.</li>
          <li><strong>Trümpfe</strong> nach Rang: Ass, König, Ober, Unter, 10 … 7 (und der Weli, wenn Schell Trumpf ist).</li>
          <li>Sonst gewinnt die höchste Karte der ausgespielten Farbe. Alles andere sticht nicht.</li>
          <li>Wird der Weli als Schlag angesagt, ist er der einzige Schlag und zugleich der Rechte – ohne Guten.</li>
          <li>
            Tischoption <strong>Weli = kleinster Trumpf</strong>: der Weli zählt dann in jeder Trumpffarbe als kleinster
            Trumpf (unter dem 7er) und muss bei Trumpfzwang mit zugegeben werden. Standard ist „kleinster Schell“.
          </li>
        </ol>
      </div>

      <div className="panel stack">
        <h2>Zugeben</h2>
        <ul>
          <li>Es gibt keinen Farbzwang und keinen Stichzwang.</li>
          <li>
            Wird <strong>Trumpf ausgespielt</strong> und hat ein <strong>Ansager</strong> noch einen gewöhnlichen Trumpf, muss er
            Trumpf zugeben oder mit einem Schlag stechen. Die Blinden nie – die wissen ja nicht, was Trumpf ist.
          </li>
          <li>Rechter und Guter müssen nie zugegeben werden. Die App lässt nur erlaubte Karten zu.</li>
        </ul>
      </div>

      <div className="panel stack">
        <h2>Runde, Bieten, Gestrichen</h2>
        <ul>
          <li>Wer zuerst <strong>3 Stiche</strong> hat, gewinnt die Runde: <strong>2 Punkte</strong>.</li>
          <li>
            Jederzeit nach der Ansage darf jedes Team <strong>bieten</strong> (+1: „Drei!“, „Vier!“…), aber nie zweimal
            hintereinander. Die anderen <strong>halten</strong> (es geht um mehr) oder <strong>gehen</strong> – dann bekommt das
            bietende Team den alten Wert.
          </li>
          <li>Ein Team mit Zielpunkten minus 2 oder mehr ist <strong>gestrichen</strong> und darf nicht mehr bieten.</li>
          <li>
            <strong>Hausregel</strong> (wie im Wattblock): Steht das führende Team 2 Punkte vor dem Ziel und hat mindestens 3
            Vorsprung, spielen die anderen automatisch auf 3 („3 gestrichen“); 1 Punkt vor dem Ziel mit mindestens 4 Vorsprung
            automatisch auf 4. Halten oder gehen – wer geht, schenkt 2 Punkte.
          </li>
          <li>
            Entscheiden darf der <strong>Ansager des gestrichenen Teams</strong>, und zwar wenn er zum ersten Mal selbst dran
            ist: der Schlag-Ansager vor seiner ersten Karte, der Trumpf-Ansager (Geber) erst am Ende des ersten Stichs, wenn er
            schon drei Karten gesehen hat.
          </li>
          <li>
            <strong>watten.org-Regel</strong> (Tischoption): ist ein Team gestrichen und führt mit mindestens 4 Punkten, wird
            automatisch Vier geboten.
          </li>
          <li>Gespielt wird auf 11, 15 oder 18. Wer das Ziel erreicht, gewinnt.</li>
        </ul>
      </div>

      <div className="panel stack">
        <h2>Woher die Regeln kommen</h2>
        <p className="small-text">
          watten.org (Hilfe), watten-suedtirol.com (Spielregeln-PDF), Wikipedia „Watten (Kartenspiel)“ und pagat.com. Watten
          ist von Dorf zu Dorf verschieden – nicht umgesetzt sind bisher Schlagtausch und Kritische (Max, Belli, Spitz), die in
          Südtirol meist nicht gespielt werden.
        </p>
      </div>
    </section>
  );
}
