# For a single native host whose configurations intentionally select different
# implementations. Default/ordinary Pod consumers should use Production instead.
module FoundationPermissionsHostVariants
  def self.configure(installer, camera_configurations:, pod_target_name: 'FoundationNativePermissions')
    camera = camera_configurations.map(&:to_s)
    raise 'Duplicate camera configuration names' unless camera.uniq == camera
    target = installer.pods_project.targets.find { |candidate| candidate.name == pod_target_name }
    raise "Missing #{pod_target_name} Pod target" unless target
    names = target.source_build_phase.files_references.map { |ref| File.basename(ref.path.to_s) }
    unless names.include?('FoundationPermissions.mm') && names.include?('FoundationPermissionsProduction.mm')
      raise 'Select FoundationNativePermissions/HostVariants before applying its configuration helper'
    end
    configurations = target.build_configurations.map(&:name)
    raise 'Unknown camera configuration' unless (camera - configurations).empty?
    target.build_configurations.each do |config|
      is_camera = camera.include?(config.name)
      settings = config.build_settings
      flags = Array(settings['GCC_PREPROCESSOR_DEFINITIONS'] || '$(inherited)')
      if flags.any? { |flag| flag.include?('FOUNDATION_PERMISSIONS_') }
        raise 'Permissions variant macros must be owned by the HostVariants helper'
      end
      settings['GCC_PREPROCESSOR_DEFINITIONS'] = flags + [is_camera ? 'FOUNDATION_PERMISSIONS_CAMERA_VARIANT=1' : 'FOUNDATION_PERMISSIONS_PRODUCTION_VARIANT=1']
      excluded = Array(settings['EXCLUDED_SOURCE_FILE_NAMES'])
      settings['EXCLUDED_SOURCE_FILE_NAMES'] = excluded + [is_camera ? 'FoundationPermissionsProduction.mm' : 'FoundationPermissions.mm']
    end
    # Static Pod frameworks must reach the consuming link invocation, per config.
    # Avoid s.frameworks=AVFoundation, which would apply to Production as well.
    installer.aggregate_targets.each do |aggregate|
      next unless aggregate.pod_targets.any? { |pod| pod.name == pod_target_name }
      aggregate.xcconfigs.each do |name, config|
        link = config.to_hash['OTHER_LDFLAGS'].to_s
        if camera.any? { |configuration| configuration.casecmp?(name) }
          # Config serializes linker flags from its parsed sets, not attributes.
          config.merge!('OTHER_LDFLAGS' => '-framework "UIKit" -framework "AVFoundation"')
        elsif link.include?('AVFoundation')
          raise "AVFoundation is not permitted in #{aggregate.name}/#{name}"
        end
        config.save_as(aggregate.xcconfig_path(name))
      end
    end
  end
end
