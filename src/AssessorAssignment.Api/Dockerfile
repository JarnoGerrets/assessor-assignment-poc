ARG DOTNET_SDK_IMAGE=mcr.microsoft.com/dotnet/sdk:10.0@sha256:20ea3ff66cb468380b277c332b64cf816a385e44179a11f43fbd9385de4b0f60
ARG DOTNET_ASPNET_IMAGE=mcr.microsoft.com/dotnet/aspnet:10.0@sha256:482bca7e7729e4a3231f67968b91a9ae167943e8d9f1c9b3e8f4ec0216c3afeb

FROM --platform=$BUILDPLATFORM ${DOTNET_SDK_IMAGE} AS build
ARG TARGETARCH
WORKDIR /source
COPY global.json ./
COPY src/AssessorAssignment.Api/AssessorAssignment.Api.csproj src/AssessorAssignment.Api/
COPY src/AssessorAssignment.Contracts/AssessorAssignment.Contracts.csproj src/AssessorAssignment.Contracts/
COPY src/AssessorAssignment.Domain/AssessorAssignment.Domain.csproj src/AssessorAssignment.Domain/
COPY src/AssessorAssignment.Infrastructure/AssessorAssignment.Infrastructure.csproj src/AssessorAssignment.Infrastructure/
COPY src/AssessorAssignment.ServiceBus/AssessorAssignment.ServiceBus.csproj src/AssessorAssignment.ServiceBus/
RUN dotnet restore src/AssessorAssignment.Api/AssessorAssignment.Api.csproj --arch "$TARGETARCH" \
    --property:IncludeEfDesignTools=false
COPY src/ ./src/
RUN dotnet publish src/AssessorAssignment.Api/AssessorAssignment.Api.csproj --configuration Release \
    --arch "$TARGETARCH" --no-restore --no-self-contained --output /app --property:IncludeEfDesignTools=false \
    --property:UseAppHost=false --property:DebugType=None --property:IsTransformWebConfigDisabled=true

FROM ${DOTNET_ASPNET_IMAGE} AS runtime
ARG VCS_REF=unknown
LABEL org.opencontainers.image.revision=${VCS_REF}
WORKDIR /app
COPY --from=build /app/ ./
COPY docs/examples/*.json ./examples/
ENV ASPNETCORE_HTTP_PORTS=8080
EXPOSE 8080
USER $APP_UID
ENTRYPOINT ["dotnet", "AssessorAssignment.Api.dll"]
