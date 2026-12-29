# Orts- und Tagesfilter im Personalportal

Crew #112 und #369, PR #431. Zielbasis a9f07f5731c6979439fe49349d332327b64a095c. Nachher bb3440b39d53ee47d9c69143f5aefd7669190fe0.

Die Bilder stammen aus lokal gebauten Crew-Ständen mit isoliertem PostgreSQL und fiktiven Konten, Einsatzorten und Schichten. In Chromium und WebKit wurden Desktop (1280 × 900) und Smartphone (360 × 900) jeweils in Hell und Dunkel geprüft. Die Chromium-Bilder hier zeigen den gleichen Abschnitt vor und nach der Änderung, die kombinierte Filterung und das Schichtdetail mit Rücklink. In beiden Engines war JavaScript deaktiviert.

Nach der Anmeldung sieht Musterpersonal eine eigene Einladung in der Musterhalle und ein Poolangebot am Marktplatz. Der Ort einer fremden Einladung steht nicht zur Auswahl. Die Probe wählt Schichttag und Einsatzort, öffnet das Detail per Tastatur oder Touch und kehrt mit beiden Filtern zur Liste zurück. Die Probe lädt das Detail erneut und setzt beide Filter nacheinander zurück. Beim Zurücksetzen des Orts bleibt der Schichttag erhalten. Das Auswahlfeld wurde mit der Tastatur in Chromium und per Fokus mit anschließender Auswahl in WebKit geprüft.

Im lokalen Produktionsbuild bestanden zehn fachliche Tests. Sie decken unter anderem Einladungen und Entwürfe, den unveränderten Zugriff auf Details, Zuordnungen, Vergütung, Verlauf, Demo und den Rückweg nach einer Ortskorrektur ab. Der HTTP-Test reproduziert den beim alten Stand verlorenen Rücklink nach einer ungültigen Antwort und prüft am neuen Stand denselben Rücklink und dieselbe Formularaktion mit Filtern. Ein weiterer HTTP-Fall prüft, dass zwei gleich angezeigte Schreibweisen mit Zeilenumbruch oder zusätzlichen Leerzeichen als eine Option erscheinen und beide Schichten finden. Es kommen ausschließlich synthetische Daten zum Einsatz.


