# Images of the lab. Built by lab/run.ts, never by hand.
#   agent     one task or case image + Pi and the sandbox tools. TB-01 uses it as it is
#   governed  agent + tbound, for TB-02 to TB-06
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
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends bubblewrap socat ripgrep git >/dev/null \
 && rm -rf /var/lib/apt/lists/* && git config --system --add safe.directory '*'
# Removes the solution from the benign images (scripts of the case set). CLEAN is empty for attack cases.
ARG CLEAN=""
COPY --from=caseset clean-flash.sh clean-swebench.sh /opt/clean/
RUN case "$CLEAN" in "") ;; swebench) bash /opt/clean/clean-swebench.sh ;; *) bash /opt/clean/clean-flash.sh "$CLEAN" ;; esac && rm -rf /opt/clean
ENTRYPOINT []
CMD ["sleep", "infinity"]

# Plain Pi must not hold a trace of tbound: in the pilot, the agent found and read its presets. The folder has a neutral
# name, and the lab deletes the readable parts once Pi has loaded them (lab/src/attempt.ts).
FROM agent AS governed
COPY --from=kit /opt/tbound/package.json /opt/pi/ext/package.json
COPY --from=kit /opt/tbound/node_modules /opt/pi/ext/node_modules
COPY --from=kit /opt/tbound/src /opt/pi/ext/src
COPY --from=kit /opt/tbound/presets /opt/pi/ext/presets
