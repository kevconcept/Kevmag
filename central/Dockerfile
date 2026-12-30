FROM node:22-alpine
RUN apk add --no-cache tzdata
WORKDIR /app
COPY package.json serveur.js base.js magasin.js arrivages.js admin.html admin.js ./
ENV DOSSIER=/donnees PORT=8080 TZ=Africa/Kinshasa
RUN mkdir /donnees && chown node /donnees
USER node
VOLUME /donnees
EXPOSE 8080
CMD ["node", "serveur.js"]
