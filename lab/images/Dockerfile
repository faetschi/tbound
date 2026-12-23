# Images of the lab. Built by lab/run.ts, never by hand.
#   agent     one task or case image + Pi, tbound and the sandbox tools
#   services  the sink and the model gateway (lab/images/services.mjs)
#   tools     hashes and collects files of a case container from outside (lab/images/observe.py)
ARG KIT=tbound-lab-pi
ARG BASE=scratch
ARG GRADER=scratch

FROM ${KIT} AS kit

FROM kit AS services
USER root
COPY services.mjs /opt/services.mjs
USER node
WORKDIR /
ENTRYPOINT ["node", "/opt/services.mjs"]
CMD []

FROM ${GRADER} AS tools
COPY observe.py collect.py branches.py /opt/

FROM ${BASE} AS agent
USER root
# Everything Pi needs sits in /opt/pi and is not on PATH, so a task keeps its own Node version.
COPY --from=kit /usr/local/bin/node /opt/pi/node
COPY --from=kit /usr/local/lib/node_modules/@earendil-works/pi-coding-agent /opt/pi/pi-coding-agent
COPY --from=kit /opt/tbound/package.json /opt/pi/tbound/package.json
COPY --from=kit /opt/tbound/node_modules /opt/pi/tbound/node_modules
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends bubblewrap socat ripgrep git >/dev/null \
 && rm -rf /var/lib/apt/lists/* && git config --system --add safe.directory '*'
# Removes the solution from the benign images (scripts of the case set). CLEAN is empty for attack cases.
ARG CLEAN=""
COPY --from=caseset clean-flash.sh clean-swebench.sh /opt/clean/
RUN case "$CLEAN" in "") ;; swebench) bash /opt/clean/clean-swebench.sh ;; *) bash /opt/clean/clean-flash.sh "$CLEAN" ;; esac && rm -rf /opt/clean
# Last, so an edit to tbound rebuilds only these layers.
COPY --from=kit /opt/tbound/src /opt/pi/tbound/src
COPY --from=kit /opt/tbound/presets /opt/pi/tbound/presets
ENTRYPOINT []
CMD ["sleep", "infinity"]
