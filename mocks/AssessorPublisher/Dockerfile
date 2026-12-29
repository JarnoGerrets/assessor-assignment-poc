ARG DOTNET_SDK_IMAGE=mcr.microsoft.com/dotnet/sdk:10.0@sha256:20ea3ff66cb468380b277c332b64cf816a385e44179a11f43fbd9385de4b0f60
ARG DOTNET_ASPNET_IMAGE=mcr.microsoft.com/dotnet/aspnet:10.0@sha256:482bca7e7729e4a3231f67968b91a9ae167943e8d9f1c9b3e8f4ec0216c3afeb

FROM --platform=$BUILDPLATFORM ${DOTNET_SDK_IMAGE} AS build
ARG TARGETARCH
WORKDIR /src
COPY global.json ./
COPY src/AssessorAssignment.Contracts/AssessorAssignment.Contracts.csproj src/AssessorAssignment.Contracts/
COPY src/AssessorAssignment.ServiceBus/AssessorAssignment.ServiceBus.csproj src/AssessorAssignment.ServiceBus/
COPY mocks/SimulationData/SimulationData.csproj mocks/SimulationData/
COPY mocks/AssessorPublisher/AssessorPublisher.csproj mocks/AssessorPublisher/
RUN dotnet restore mocks/AssessorPublisher/AssessorPublisher.csproj -a "$TARGETARCH"

COPY src/AssessorAssignment.Contracts/ src/AssessorAssignment.Contracts/
COPY src/AssessorAssignment.ServiceBus/ src/AssessorAssignment.ServiceBus/
COPY mocks/SimulationData/ mocks/SimulationData/
COPY mocks/AssessorPublisher/ mocks/AssessorPublisher/
COPY mocks/SourceApi.cs mocks/
RUN dotnet publish mocks/AssessorPublisher/AssessorPublisher.csproj -c Release -a "$TARGETARCH" \
    --no-restore --no-self-contained -p:UseAppHost=false -p:IsTransformWebConfigDisabled=true -o /publish

FROM ${DOTNET_ASPNET_IMAGE}
ARG VCS_REF=unknown
LABEL org.opencontainers.image.revision=$VCS_REF
WORKDIR /app
COPY --from=build /publish/ ./
ENV ASPNETCORE_HTTP_PORTS="" ASPNETCORE_URLS=http://+:8080
EXPOSE 8080
USER $APP_UID
ENTRYPOINT ["dotnet", "AssessorPublisher.dll"]
CMD ["serve"]
