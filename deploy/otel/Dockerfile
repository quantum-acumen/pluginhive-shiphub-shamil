# ShipHub's collector sidecar: ADOT pinned by version AND digest, plus our
# config from Git. Built and tagged with the commit SHA like the services,
# so each deploy runs exactly the config of its commit.
FROM public.ecr.aws/aws-observability/aws-otel-collector:v0.52.0@sha256:3e59ab30359e7593c4d43e990284a18641b0ffdc6eda557142014e3739c66923

# The base image starts /awscollector --config=/etc/otel-config.yaml.
COPY collector.yaml /etc/otel-config.yaml
