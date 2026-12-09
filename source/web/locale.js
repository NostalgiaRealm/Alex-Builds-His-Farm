const fields=['name','title','choose','play','settings','language','fullscreen','resolution','auto','scale','off','cancel','apply','skip','loading','use','select','keyboard','failed'];
const rows={
  nl:['Nederlands','Alex op de boerderij','Kies je taal','Spelen','Beeldinstellingen','Taal','Volledig scherm','Resolutie','Automatisch','Renderschaal','Uit','Annuleren','Toepassen','Overslaan','Laden…','Actie','Kiezen','Toetsenbord','Het spel kon niet starten.'],
  en:['English','Alex Builds His Farm','Choose your language','Play','Display settings','Language','Fullscreen','Resolution','Auto / native','Render scale','Off','Cancel','Apply','Skip','Loading…','Use','Select','Keyboard','The game could not start.'],
  fr:['Français','Alex à la ferme','Choisis ta langue','Jouer','Affichage','Langue','Plein écran','Résolution','Automatique','Échelle de rendu','Désactivé','Annuler','Appliquer','Passer','Chargement…','Agir','Choisir','Clavier','Le jeu n’a pas pu démarrer.'],
  de:['Deutsch','Alex auf dem Bauernhof','Sprache auswählen','Spielen','Anzeigeeinstellungen','Sprache','Vollbild','Auflösung','Automatisch','Renderskalierung','Aus','Abbrechen','Übernehmen','Überspringen','Laden…','Aktion','Wählen','Tastatur','Das Spiel konnte nicht starten.'],
  'pt-BR':['Português (Brasil)','Alex o Fazendeiro','Escolha o idioma','Jogar','Configurações de vídeo','Idioma','Tela cheia','Resolução','Automática','Escala de renderização','Desligado','Cancelar','Aplicar','Pular','Carregando…','Ação','Selecionar','Teclado','Não foi possível iniciar o jogo.'],
  es:['Español','Alex en la granja','Elige tu idioma','Jugar','Ajustes de pantalla','Idioma','Pantalla completa','Resolución','Automática','Escala de renderizado','Desactivado','Cancelar','Aplicar','Saltar','Cargando…','Acción','Elegir','Teclado','No se pudo iniciar el juego.']
};
export const languages=Object.fromEntries(Object.entries(rows).map(([k,row])=>[k,Object.fromEntries(fields.map((f,i)=>[f,row[i]]))]));
