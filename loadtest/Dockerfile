# The k6 runner for one-off Fargate tasks: same k6 build as on the laptop.
FROM grafana/k6:2.4.0@sha256:3d8e5c7f1d53ec59408c2ffbd9943602a0985ffcbd4a2430ec00f3ffca89796e
COPY --chown=k6:k6 . /loadtest
WORKDIR /loadtest
ENTRYPOINT ["sh", "-c", "exec k6 run --quiet \"${TEST:?TEST is rates or webhook}.js\""]
